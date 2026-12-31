import { DownloadIcon, Maximize2Icon, Minimize2Icon } from 'lucide-react';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useObjectUrl } from '@clio/view-kit/react/use-object-url';
import { OverlayContainer } from '@clio/view-kit/react/overlay-container';
import { cn } from '@clio/view-kit/react/cn';
import { FileViewerInformationHost } from '@clio/view-kit/a2ui/file-viewer-context';
import { useFileViewerFacts } from '@clio/view-kit/a2ui/file-viewer-facts';
import { ResourceLoading, ViewerReadError } from './resource-states';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { ToolbarAction, ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { ViewerZoomControls } from '@clio/view-kit/a2ui/viewer-zoom-controls';
import { themedSvgBytes, useHtmlPreviewTheme } from '@clio/view-kit/a2ui/html-preview-theme';
import { useElementFullscreen } from './use-element-fullscreen';
import { t } from '@lingui/core/macro';

const MAX_SCALE = 8;
const STEP = 1.2;

/**
 * An image centered on the viewer background, fitted to the window, with
 * explicit zoom, ordinary scrolling, and click-and-drag panning when zoomed
 * beyond fit. In a frame the natural size and zoom are facts and Format holds
 * zoom out and zoom in; zooming out stops at the fitted size, which then
 * follows the window. On its own the image keeps one row with its size, zoom,
 * Download and fullscreen.
 */
export function ImageResourceView({
  bytes,
  error,
  mediaType,
  name,
  onRetry,
}: {
  bytes?: Uint8Array;
  error?: string;
  mediaType: string;
  name: string;
  onRetry?: () => void;
}) {
  const theme = useHtmlPreviewTheme();
  const displayBytes = useMemo(
    () =>
      bytes && mediaType.split(';', 1)[0]?.trim() === 'image/svg+xml'
        ? themedSvgBytes(bytes, theme)
        : bytes,
    [bytes, mediaType, theme],
  );
  const url = useObjectUrl(displayBytes, mediaType);
  const toolbarHost = useContext(ViewerToolbarHost);
  const [localToolbarHost, setLocalToolbarHost] = useState<HTMLDivElement | null>(null);
  const framed = useContext(FileViewerInformationHost) !== undefined;
  const inheritedOverlay = useContext(OverlayContainer);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const { fullscreenHost, fullscreen, toggle: toggleFullscreen } = useElementFullscreen(hostRef);
  const [failedImageUrl, setFailedImageUrl] = useState<string>();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [image, setImage] = useState<{ bytes?: Uint8Array; width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [zoom, setZoom] = useState<{ bytes: Uint8Array; scale: number }>();
  const [dragging, setDragging] = useState(false);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const pendingAnchorRef = useRef<{
    imgX: number;
    imgY: number;
    viewX: number;
    viewY: number;
  } | null>(null);
  useEffect(() => {
    const host = viewportRef.current;
    if (!host) return;
    const update = () => {
      // Hidden (under Lineage or in a background tab) it measures 0: keep the last fit.
      if (!host.clientWidth && !host.clientHeight) return;
      setViewport((prev) =>
        prev.width === host.clientWidth && prev.height === host.clientHeight
          ? prev
          : { width: host.clientWidth, height: host.clientHeight },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, [url, error]);
  const loaded = Boolean(url && bytes && image.bytes === bytes && image.width && image.height);
  const fit = loaded
    ? Math.min(
        Math.max(1, viewport.width - 32) / image.width,
        Math.max(1, viewport.height - 32) / image.height,
        1,
      )
    : 1;
  const zoomed = zoom !== undefined && zoom.bytes === bytes;
  const scale = zoomed ? zoom.scale : fit;
  const canPan =
    loaded &&
    zoomed &&
    viewport.width > 0 &&
    viewport.height > 0 &&
    (image.width * scale + 32 > viewport.width + 1 ||
      image.height * scale + 32 > viewport.height + 1);
  if (!canPan && dragging) setDragging(false);
  const dimensions = loaded ? `${image.width} × ${image.height}` : undefined;
  const percent = loaded ? `${Math.round(scale * 100)}%` : undefined;
  // The frame states the image's size (frame-bar 06) and two zoom icons; a zoom off
  // the fitted size is one more fact, which folds before any control does.
  useFileViewerFacts(
    dimensions ? (zoomed && percent ? [dimensions, percent] : [dimensions]) : undefined,
  );
  const zoomToScale = useCallback(
    (nextScale: number, anchor?: { x: number; y: number }) => {
      const host = viewportRef.current;
      // Reaching the fitted size hands the scale back to the window.
      if (!bytes || nextScale <= fit + 1e-6) {
        pendingAnchorRef.current = null;
        setZoom(undefined);
        host?.scrollTo?.({ top: 0, left: 0 });
        return;
      }
      const clamped = Math.min(MAX_SCALE, nextScale);
      if (host && loaded) {
        const viewX = anchor ? anchor.x : host.clientWidth / 2;
        const viewY = anchor ? anchor.y : host.clientHeight / 2;
        const contentW = Math.max(host.clientWidth, image.width * scale + 32);
        const contentH = Math.max(host.clientHeight, image.height * scale + 32);
        const imgLeft = (contentW - image.width * scale) / 2;
        const imgTop = (contentH - image.height * scale) / 2;
        pendingAnchorRef.current = {
          imgX: (host.scrollLeft + viewX - imgLeft) / scale,
          imgY: (host.scrollTop + viewY - imgTop) / scale,
          viewX,
          viewY,
        };
      }
      setZoom({ bytes, scale: clamped });
    },
    [bytes, fit, image.height, image.width, loaded, scale],
  );
  useLayoutEffect(() => {
    const pending = pendingAnchorRef.current;
    const host = viewportRef.current;
    if (!pending || !host || !loaded) return;
    pendingAnchorRef.current = null;
    const contentW = Math.max(host.clientWidth, image.width * scale + 32);
    const contentH = Math.max(host.clientHeight, image.height * scale + 32);
    const imgLeft = (contentW - image.width * scale) / 2;
    const imgTop = (contentH - image.height * scale) / 2;
    host.scrollLeft = Math.max(0, imgLeft + pending.imgX * scale - pending.viewX);
    host.scrollTop = Math.max(0, imgTop + pending.imgY * scale - pending.viewY);
  }, [image.height, image.width, loaded, scale]);
  const zoomIn = useCallback(() => {
    zoomToScale(scale * STEP);
  }, [scale, zoomToScale]);
  const zoomOut = useCallback(() => {
    zoomToScale(scale / STEP);
  }, [scale, zoomToScale]);
  const resetZoom = useCallback(() => {
    pendingAnchorRef.current = null;
    setZoom(undefined);
    viewportRef.current?.scrollTo?.({ top: 0, left: 0 });
  }, []);
  useEffect(() => {
    if (canPan) return;
    dragRef.current = null;
    pinchRef.current = null;
    activePointersRef.current.clear();
  }, [canPan]);
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!canPan) return;
      if (event.pointerType !== 'touch' && event.button !== 0) return;
      const host = viewportRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      // Leave native scrollbar tracks and thumbs to the browser.
      if (
        event.clientX >= rect.left + host.clientWidth ||
        event.clientY >= rect.top + host.clientHeight
      ) {
        return;
      }
      event.preventDefault();
      host.focus({ preventScroll: true });
      try {
        host.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or detached pointers may reject capture.
      }
      activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activePointersRef.current.size === 2) {
        dragRef.current = null;
        setDragging(false);
        const [first, second] = Array.from(activePointersRef.current.values());
        const distance = Math.hypot(second.x - first.x, second.y - first.y);
        if (distance > 0) pinchRef.current = { distance, scale };
        return;
      }
      if (activePointersRef.current.size === 1) {
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          scrollLeft: host.scrollLeft,
          scrollTop: host.scrollTop,
        };
        setDragging(true);
      }
    },
    [canPan, scale],
  );
  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!activePointersRef.current.has(event.pointerId)) return;
      const host = viewportRef.current;
      if (!host) return;
      activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchRef.current && activePointersRef.current.size === 2) {
        const [first, second] = Array.from(activePointersRef.current.values());
        const distance = Math.hypot(second.x - first.x, second.y - first.y);
        if (distance > 0) {
          const rect = host.getBoundingClientRect();
          zoomToScale(pinchRef.current.scale * (distance / pinchRef.current.distance), {
            x: (first.x + second.x) / 2 - rect.left,
            y: (first.y + second.y) / 2 - rect.top,
          });
        }
        return;
      }
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const maxLeft = Math.max(0, host.scrollWidth - host.clientWidth);
      const maxTop = Math.max(0, host.scrollHeight - host.clientHeight);
      const rawLeft = drag.scrollLeft - (event.clientX - drag.startX);
      const rawTop = drag.scrollTop - (event.clientY - drag.startY);
      const nextLeft = Math.min(maxLeft, Math.max(0, rawLeft));
      const nextTop = Math.min(maxTop, Math.max(0, rawTop));
      host.scrollLeft = nextLeft;
      host.scrollTop = nextTop;
      if (nextLeft !== rawLeft) {
        drag.startX = event.clientX;
        drag.scrollLeft = nextLeft;
      }
      if (nextTop !== rawTop) {
        drag.startY = event.clientY;
        drag.scrollTop = nextTop;
      }
    },
    [zoomToScale],
  );
  const endPointer = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    if (activePointersRef.current.size < 2) pinchRef.current = null;
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
    const host = viewportRef.current;
    if (host?.hasPointerCapture?.(event.pointerId)) {
      try {
        host.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was already released.
      }
    }
  }, []);
  useEffect(() => {
    const host = viewportRef.current;
    if (!host) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = host.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (event.deltaY < 0) zoomToScale(scale * STEP, anchor);
      else zoomToScale(scale / STEP, anchor);
    };
    // Non-passive, so Ctrl or ⌘ with the wheel zooms the image and not the window.
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [url, error, scale, zoomToScale]);
  if (error || (url && failedImageUrl === url))
    return (
      <ViewerReadError
        error={error || t`The image bytes could not be decoded.`}
        onRetry={error ? onRetry : undefined}
      />
    );
  if (!url) return <ResourceLoading label={t`Loading ${name}`} />;
  return (
    <OverlayContainer.Provider value={fullscreenHost ?? inheritedOverlay}>
      <ViewerToolbarHost.Provider value={framed ? toolbarHost : localToolbarHost}>
        <div
          ref={hostRef}
          className="@container/viewer flex h-full min-h-0 flex-col overflow-hidden bg-background [--app-banner-offset:0px]"
        >
          {!framed ? (
            <div className="flex h-[34px] shrink-0 items-center gap-px border-b border-border px-1.5">
              <span className="flex min-w-0 flex-1 gap-2 truncate px-1.5 text-caption text-muted-foreground tabular-nums">
                {dimensions ? <span>{dimensions}</span> : null}
                {percent ? <span>{percent}</span> : null}
              </span>
              <div className="flex shrink-0 items-center gap-px" ref={setLocalToolbarHost} />
            </div>
          ) : null}
          {framed || localToolbarHost ? (
            <ViewerZoomControls
              label={t`Image zoom`}
              onIn={zoomIn}
              onOut={zoomOut}
              onReset={resetZoom}
              disabledIn={scale >= MAX_SCALE}
              disabledOut={!zoomed}
            />
          ) : null}
          {!framed && localToolbarHost && bytes ? (
            <ViewerToolbarContent>
              <ToolbarAction
                label={t`Download file`}
                onClick={() => downloadBytes(bytes, mediaType, name)}
              >
                <DownloadIcon aria-hidden="true" />
              </ToolbarAction>
              <ToolbarAction
                label={fullscreen ? t`Exit image fullscreen` : t`View image fullscreen`}
                onClick={() => void toggleFullscreen()}
              >
                {fullscreen ? (
                  <Minimize2Icon aria-hidden="true" />
                ) : (
                  <Maximize2Icon aria-hidden="true" />
                )}
              </ToolbarAction>
            </ViewerToolbarContent>
          ) : null}
          <div
            ref={viewportRef}
            role="region"
            aria-label={t`Zoomable image ${name}`}
            tabIndex={0}
            data-slot="image-viewport"
            data-pan-state={dragging ? 'dragging' : canPan ? 'ready' : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
            onLostPointerCapture={endPointer}
            className={cn(
              'min-h-0 flex-1 overflow-auto overscroll-contain bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
              canPan && 'select-none touch-none',
              canPan && (dragging ? 'cursor-grabbing' : 'cursor-grab'),
            )}
          >
            <div className="grid min-h-full w-max min-w-full place-content-center place-items-center p-4">
              <img
                alt={name}
                src={url}
                draggable={false}
                onError={() => setFailedImageUrl(url)}
                onDragStart={(event) => event.preventDefault()}
                onLoad={(event) =>
                  setImage({
                    bytes,
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                }
                className="block max-w-none select-none bg-[linear-gradient(45deg,var(--muted)_25%,transparent_25%),linear-gradient(-45deg,var(--muted)_25%,transparent_25%),linear-gradient(45deg,transparent_75%,var(--muted)_75%),linear-gradient(-45deg,transparent_75%,var(--muted)_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0px]"
                style={
                  loaded
                    ? { width: image.width * scale, height: image.height * scale }
                    : { maxWidth: '100%', visibility: 'hidden' }
                }
              />
            </div>
          </div>
        </div>
      </ViewerToolbarHost.Provider>
    </OverlayContainer.Provider>
  );
}
