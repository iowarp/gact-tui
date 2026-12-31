import { isClioReference } from '@clio/core/v3';
import { ExternalLinkIcon, ImageOffIcon } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { useObjectUrl } from '@/hooks/use-object-url';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ExternalLink } from '@/components/ui/external-link';
import { StateView } from '@clio/view-kit/react/state-view';
import { ClosedViewCard } from './closed-view-card';
import { referenceFailure, type A2uiReferenceFailure } from '@/lib/a2ui/reference-failure';
import { useA2uiReference, type A2uiReferenceState } from '@/lib/a2ui/use-a2ui-reference';
import { useA2uiUrlGuard } from '@/lib/a2ui/url-guard';
import { buildZoneReference, type DataZoneReference } from './data-zone-reference';
import { downloadUrl, filenameStemFromTitle } from './surface-export';
import { SurfaceFullScreenHost, useSurfaceFullScreen } from './surface-full-screen';
import { SurfaceToolbar, type SurfaceCapabilities } from './surface-toolbar';
import { themedSvgBytes, useHtmlPreviewTheme } from './html-preview-theme';
import {
  VIEWER_CAPTURE_MOUNT,
  VIEWER_CAPTURE_RELEASE,
  VIEWER_DEFERRED_ATTRIBUTE,
  VIEWER_OFFSCREEN_ATTRIBUTE,
} from './viewer-capture-mount';
import { t } from '@lingui/core/macro';

export type A2uiMediaKind = 'image' | 'video' | 'audio' | 'file';

/** Remember observed natural image dimensions so remounts reserve exact space without jumping. */
const MAX_DIMENSION_CACHE = 256;
const imageDimensionsCache = new Map<string, { width: number; height: number }>();

function rememberImageDimensions(url: string, width: number, height: number) {
  if (width <= 0 || height <= 0) return;
  imageDimensionsCache.delete(url);
  imageDimensionsCache.set(url, { width, height });
  while (imageDimensionsCache.size > MAX_DIMENSION_CACHE) {
    const oldest = imageDimensionsCache.keys().next().value;
    if (oldest === undefined) break;
    imageDimensionsCache.delete(oldest);
  }
}

function isNearOrCaptureViewport(node: HTMLElement): boolean {
  if (node.closest('[data-a2ui-viewport="capture"]')) return true;
  const rect = node.getBoundingClientRect();
  // A virtualized transcript can translate rows via CSS transform without
  // triggering IntersectionObserver; check real viewport bounds too.
  return (
    (rect.width > 0 || rect.height > 0) &&
    rect.top < window.innerHeight + 400 &&
    rect.bottom > -400
  );
}

/** Latches true once the element is near the viewport, in a capture portal, or IO is absent. */
function useNearViewport(ref: RefObject<HTMLDivElement | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');

  // Check initial bounds before passive effects (such as useA2uiVisualViewer)
  // report readiness, so on-screen media never sends a premature offscreen report.
  useLayoutEffect(() => {
    if (near) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined' || isNearOrCaptureViewport(node)) {
      // oxlint-disable-next-line react/set-state-in-effect -- commit initial viewport state before paint/report
      setNear(true);
    }
  }, [near, ref]);

  useEffect(() => {
    if (near) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      // oxlint-disable-next-line react/set-state-in-effect -- fallback when IO is absent
      setNear(true);
      return;
    }
    if (isNearOrCaptureViewport(node)) {
      setNear(true);
      return;
    }
    const latch = () => {
      setNear(true);
      observer.disconnect();
      window.removeEventListener('scroll', onScroll, true);
    };
    const onScroll = () => {
      if (isNearOrCaptureViewport(node)) latch();
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latch();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [near, ref]);

  return near;
}

/** Reserved box style when the image's dimensions are known (variant or prior load), else undefined. */
function knownMediaPlaceholderStyle(
  kind: Exclude<A2uiMediaKind, 'file'>,
  variant: A2uiMediaProps['variant'],
  url: string,
): CSSProperties | undefined {
  if (kind !== 'image') return undefined;
  switch (variant) {
    case 'icon':
      return { width: 24, height: 24 };
    case 'avatar':
      return { width: 40, height: 40, borderRadius: '50%' };
    case 'smallFeature':
      return { width: 100, height: 100 };
    case 'header':
      return { width: '100%', height: 200 };
    default: {
      const dims = imageDimensionsCache.get(url);
      if (!dims) return undefined;
      return {
        width: '100%',
        maxWidth: dims.width,
        maxHeight: 'min(400px, 45vh)',
        aspectRatio: `${dims.width} / ${dims.height}`,
      };
    }
  }
}

const KIND_UNAVAILABLE: Record<A2uiMediaKind, string> = {
  image: t`Image unavailable`,
  video: t`Video unavailable`,
  audio: t`Audio unavailable`,
  file: t`File unavailable`,
};

const KIND_BLOCKED: Record<A2uiMediaKind, string> = {
  image: t`Image blocked`,
  video: t`Video blocked`,
  audio: t`Audio blocked`,
  file: t`File blocked`,
};

const KIND_LOADING: Record<A2uiMediaKind, string> = {
  image: t`Loading image…`,
  video: t`Loading video…`,
  audio: t`Loading audio…`,
  file: t`Loading file…`,
};

function externalNotLoadedTitle(kind: A2uiMediaKind, host: string): string {
  switch (kind) {
    case 'image':
      return t`Image from ${host} not loaded`;
    case 'video':
      return t`Video from ${host} not loaded`;
    case 'audio':
      return t`Audio from ${host} not loaded`;
    case 'file':
      return t`File from ${host} not loaded`;
  }
}

export interface A2uiMediaProps {
  kind: Exclude<A2uiMediaKind, 'file'>;
  /** The component id, for the URL-guard's `VALIDATION_FAILED` pointer. */
  componentId: string;
  /** The resolved (post-binding) `url` property. */
  url: string;
  /** Accessible name (Image `description`, AudioPlayer `description`, Video label). */
  label?: string;
  objectFit?: CSSProperties['objectFit'];
  variant?: 'icon' | 'avatar' | 'smallFeature' | 'mediumFeature' | 'largeFeature' | 'header';
}

/** Preserve the catalog's image sizing without letting a figure fill the transcript. */
function imageVariantStyle(variant: A2uiMediaProps['variant']): CSSProperties {
  switch (variant) {
    case 'icon':
      return { width: 24, height: 24 };
    case 'avatar':
      return { width: 40, height: 40, borderRadius: '50%' };
    case 'smallFeature':
      return { maxWidth: 100, maxHeight: 100 };
    case 'header':
      return { width: '100%', height: 200 };
    default:
      return { maxWidth: '100%', maxHeight: 'min(400px, 45vh)' };
  }
}

/** A media component's typed failure, in place of the element (never a broken image). */
export function A2uiMediaNotice({
  failure,
  kind,
  title,
}: {
  failure: A2uiReferenceFailure;
  kind: A2uiMediaKind;
  title?: string;
}) {
  return (
    <Alert data-reason={failure.code} variant="destructive">
      <ImageOffIcon aria-hidden="true" />
      <AlertTitle>{title ?? KIND_UNAVAILABLE[kind]}</AlertTitle>
      <AlertDescription>{failure.message}</AlertDescription>
    </Alert>
  );
}

/**
 * External `https:` media is never fetched automatically (A2 decision): a
 * surface is model-authored, so loading an arbitrary remote URL would let the
 * payload make the viewer's machine contact any host (tracking, data in the
 * query string), and the desktop CSP blocks it anyway. The component says so
 * and offers an explicit, user-initiated open in the system browser instead.
 */
export function A2uiExternalMedia({ kind, url }: { kind: A2uiMediaKind; url: string }) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // A malformed URL never reaches here (the guard rejects it); keep the raw text.
  }
  return (
    <Alert data-reason="external_media_not_loaded">
      <ExternalLinkIcon aria-hidden="true" />
      <AlertTitle>{externalNotLoadedTitle(kind, host)}</AlertTitle>
      <AlertDescription>
        <p>{t`Content from other sites is not loaded automatically in agent views.`}</p>
        <ExternalLink className="w-fit underline underline-offset-3" href={url}>
          {t`Open ${host} in your browser`}
        </ExternalLink>
      </AlertDescription>
    </Alert>
  );
}

/**
 * `clio.image.v1`'s G0 row: "download the original; full screen; Reference
 * this." (Video/Audio are not in the G0 table and keep their bare elements
 * below.) The original bytes are already resolved to `state.objectUrl` by
 * `useA2uiReference` — downloading is just pointing an anchor at that same
 * `blob:` URL (`downloadUrl`), no second fetch.
 */
/** The image's download filename: the resolved name, slugified, kept as-is if it already carries an extension, else suffixed from the media type. */
function imageDownloadFilename(name: string, mediaType: string | undefined): string {
  const slug = filenameStemFromTitle(name);
  if (/\.[a-z0-9]{1,5}$/iu.test(slug)) return slug;
  const extension = (mediaType || 'image/png').split('/').at(-1) || 'png';
  return `${slug}.${extension}`;
}

function ReferenceImage({
  componentId,
  dimensionKey,
  sourceRef,
  label,
  objectFit,
  onError,
  rememberDimensions = true,
  state,
  variant,
}: {
  componentId: string;
  dimensionKey: string;
  sourceRef: string;
  label: string | undefined;
  objectFit: CSSProperties['objectFit'];
  onError: () => void;
  rememberDimensions?: boolean;
  state: A2uiReferenceState;
  variant: A2uiMediaProps['variant'];
}) {
  const [fullscreen, setFullscreen] = useSurfaceFullScreen();
  const name = state.resolution?.name || label || 'image';
  const objectUrl = state.objectUrl;
  const theme = useHtmlPreviewTheme();
  const svgBytes = useMemo(
    () =>
      state.bytes && state.resolution?.media_type?.split(';', 1)[0]?.trim() === 'image/svg+xml'
        ? themedSvgBytes(state.bytes, theme)
        : undefined,
    [state.bytes, state.resolution?.media_type, theme],
  );
  const svgUrl = useObjectUrl(svgBytes, 'image/svg+xml');

  const buildReference = (): DataZoneReference =>
    buildZoneReference({
      componentLabel: label || 'Image',
      datasetLabel: name,
      filters: [],
      previewColumns: [],
      previewRows: [],
      query: { name, sourceRef, mediaType: state.resolution?.media_type },
      zoneDescription: 'the whole image',
    });

  const capabilities: SurfaceCapabilities = {
    imageAttention: true,
    captureComponentId: componentId,
    buildReference,
    exportFormats: [
      {
        id: 'original',
        label: t`Original image`,
        run: () => {
          if (objectUrl)
            downloadUrl(objectUrl, imageDownloadFilename(name, state.resolution?.media_type));
        },
      },
    ],
    fullScreen: { isOpen: fullscreen, onToggle: () => setFullscreen(!fullscreen) },
  };

  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    if (!rememberDimensions) return;
    const target = event.currentTarget;
    rememberImageDimensions(dimensionKey, target.naturalWidth, target.naturalHeight);
  };

  const image = (
    <img
      alt={label ?? ''}
      className={
        fullscreen ? 'block h-full min-h-0 w-full min-w-0 object-contain' : 'max-w-full rounded-md'
      }
      decoding="async"
      draggable={false}
      onDragStart={(event) => event.preventDefault()}
      onError={onError}
      onLoad={onLoad}
      src={svgUrl ?? state.objectUrl}
      style={fullscreen ? { objectFit: 'contain' } : { ...imageVariantStyle(variant), objectFit }}
    />
  );
  return (
    <div className="group relative" data-slot="a2ui-media-image">
      <SurfaceToolbar capabilities={capabilities} />
      <SurfaceFullScreenHost
        fullscreen={fullscreen}
        headerExtra={<SurfaceToolbar capabilities={capabilities} floating={false} />}
        layout="media"
        onOpenChange={setFullscreen}
        title={name}
      >
        {fullscreen ? (
          image
        ) : (
          <button
            aria-label={t`Enlarge ${name}`}
            type="button"
            className="block max-w-full cursor-zoom-in rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => setFullscreen(true)}
          >
            {image}
          </button>
        )}
      </SurfaceFullScreenHost>
    </div>
  );
}

function ReferenceMedia({ componentId, kind, label, objectFit, url, variant }: A2uiMediaProps) {
  const { settings } = useConnectionSettings();
  const dimensionKey = `${connectionScope(settings)}\u0000${url}`;
  const frameRef = useRef<HTMLDivElement>(null);
  const nearViewport = useNearViewport(frameRef);
  const [captured, setCaptured] = useState(0);
  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const onMount = () => setCaptured((count) => count + 1);
    const onRelease = () => setCaptured((count) => Math.max(0, count - 1));
    element.addEventListener(VIEWER_CAPTURE_MOUNT, onMount);
    element.addEventListener(VIEWER_CAPTURE_RELEASE, onRelease);
    return () => {
      element.removeEventListener(VIEWER_CAPTURE_MOUNT, onMount);
      element.removeEventListener(VIEWER_CAPTURE_RELEASE, onRelease);
    };
  }, []);
  const active = nearViewport || captured > 0;
  const offscreen = !nearViewport;
  const deferred = offscreen && captured === 0;
  const state = useA2uiReference(url, { enabled: active });
  const [undisplayable, setUndisplayable] = useState<string>();
  const failure =
    state.failure ??
    (undisplayable && undisplayable === state.objectUrl
      ? referenceFailure('undisplayable')
      : undefined);

  let body: ReactNode;
  if (failure?.closedView) {
    body = <ClosedViewCard fallbackName={label} record={failure.closedView} />;
  } else if (failure) {
    body = <A2uiMediaNotice failure={failure} kind={kind} />;
  } else if (!active || state.pending || !state.objectUrl) {
    const reservedStyle = knownMediaPlaceholderStyle(kind, variant, dimensionKey);
    const readinessAttrs = active
      ? { 'aria-busy': true as const, 'data-visual-state': 'loading' }
      : {};
    body = reservedStyle ? (
      <div
        className="flex items-center justify-center rounded-md border border-border/60 bg-muted/25 px-3 py-2"
        data-slot="a2ui-media-loading"
        style={reservedStyle}
        {...readinessAttrs}
      >
        {active ? (
          <StateView kind="loading" size="row" title={KIND_LOADING[kind]} />
        ) : (
          <span className="sr-only">{KIND_LOADING[kind]}</span>
        )}
      </div>
    ) : (
      <div
        className="w-fit max-w-full rounded-md border border-border/60 bg-muted/20 px-3 py-1.5"
        data-slot="a2ui-media-loading"
        {...readinessAttrs}
      >
        {active ? (
          <StateView kind="loading" size="row" title={KIND_LOADING[kind]} />
        ) : (
          <span className="text-xs text-muted-foreground">{KIND_LOADING[kind]}</span>
        )}
      </div>
    );
  } else {
    const onError = () => setUndisplayable(state.objectUrl);
    if (kind === 'image') {
      body = (
        <ReferenceImage
          componentId={componentId}
          dimensionKey={dimensionKey}
          sourceRef={url}
          label={label}
          objectFit={objectFit}
          onError={onError}
          rememberDimensions={!offscreen}
          state={state}
          variant={variant}
        />
      );
    } else if (kind === 'video') {
      body = (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- protocol carries no caption track
        <video
          aria-label={label}
          className="w-full rounded-md"
          controls
          playsInline
          preload="metadata"
          onError={onError}
          src={state.objectUrl}
        />
      );
    } else {
      body = (
        <audio
          aria-label={label}
          className="w-full"
          controls
          onError={onError}
          src={state.objectUrl}
        />
      );
    }
  }

  // Keep a persistent outer frame matching ViewerFileGate: while off screen,
  // data-viewer-offscreen stays on the frame even during capture-only mounts so
  // the capture does not invalidate its own view_revision.
  return (
    <div
      className="min-w-0"
      data-slot="a2ui-media-gate"
      ref={frameRef}
      {...{
        [VIEWER_DEFERRED_ATTRIBUTE]: deferred ? '' : undefined,
        [VIEWER_OFFSCREEN_ATTRIBUTE]: offscreen ? '' : undefined,
      }}
    >
      {body}
    </div>
  );
}

/**
 * The ONE renderer behind the kernel `Image` / `Video` / `AudioPlayer`
 * components. The URL is guarded first (owner decision 11's allowlist); a CLIO
 * reference then resolves through the service and renders from a `blob:` URL
 * read with the connection's bearer (works for a local or remote CLIO); an
 * external `https:` URL is shown as an explicit link, never auto-loaded.
 */
export function A2uiMedia({ componentId, kind, label, objectFit, url, variant }: A2uiMediaProps) {
  const guard = useA2uiUrlGuard(componentId, 'url', url);
  if (!guard.ok) {
    return (
      <A2uiMediaNotice
        failure={{ code: 'url_blocked', message: guard.message }}
        kind={kind}
        title={KIND_BLOCKED[kind]}
      />
    );
  }
  if (!isClioReference(url)) return <A2uiExternalMedia kind={kind} url={url} />;
  return (
    <ReferenceMedia
      componentId={componentId}
      kind={kind}
      label={label}
      objectFit={objectFit}
      url={url}
      variant={variant}
    />
  );
}
