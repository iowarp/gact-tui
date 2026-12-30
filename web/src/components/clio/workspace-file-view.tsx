import type { ReactNode } from 'react';
import { viewWorkspacePathSchema } from '@clio/core/v3';
import {
  WorkspaceDocumentView,
  WorkspaceFileComments,
  officeMediaType,
} from './comments/file-comments';
import { imageRegionAnchor, pdfRegionAnchor } from './comments/region-anchors';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { keepEqualBytes } from '@/lib/keep-equal-bytes';
import { useQuery } from '@tanstack/react-query';
import { BookOpenIcon, CodeIcon, EyeIcon } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';

import { cadFormatOf } from './cad-file-format';
import { ClientFileViewHost } from './client-file-view';
import {
  fileName,
  HDF5_MEDIA_TYPE,
  inferredWorkspaceMediaType,
  isSvg,
} from './resource-media-types';
import { useRepository } from '@/hooks/use-repository';
import { useHdf5ViewerSupported } from '@/hooks/use-hdf5-viewer-supported';
import { useConnectionSettings } from '@/providers/connection-provider';
import { isTextMediaType } from '@/lib/media-types';
import { INLINE_PREVIEW_MAX_BYTES, VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { WorkspaceFileLineage } from './artifact-lineage-view';
import { ClioDocumentWorkspace } from './document-workspace';
import { PREPARING_PDF_EXPORT } from './document-open-menu';
import { useFileViewerActions } from './file-viewer-action-context';
import { isHtmlFile } from '@/lib/html-in-browser';
import { ClioPdfPreview } from './pdf-preview';
import { PendingPageReadout, PendingZoomControls } from './viewer-zoom-controls';
import {
  ResourceLoading,
  ViewerNoPreview,
  ViewerReadError,
  ViewerTooLarge,
} from './resource-states';
import { FileViewerShell } from './file-viewer-shell';
import { PluginFileView } from './plugin-view/plugin-file-view';
import { useFileViewer } from './plugin-view/use-file-viewer';
import type { FileViewerSource } from './file-viewer-source';
import { ImageResourceView } from './image-resource-view';
import { WorkspaceTextView } from './workspace-text-view';
import { WorkspaceOfficePreview } from './workspace-office-preview';
import { useWorkspaceTextProbe } from './use-text-sniff-probe';
import { t, ph } from '@lingui/core/macro';


const PREPARING_PDF_ROWS = [PREPARING_PDF_EXPORT];

/** While an Office file loads, its Download ▾ already holds Export to PDF, off. */
function PreparingPdfExport() {
  useFileViewerActions(PREPARING_PDF_ROWS);
  return null;
}

interface WorkspaceFileViewProps {
  workspaceId: string;
  path: string;
  size?: number;
  mediaType?: string;
  /** HDF5 only: the object to open on, from an `@file.h5::/path` reference. */
  locator?: string;
  /** PDF only: the page to open on, when the caller already knows which page
   * matters (e.g. the page range an agent's view_pdf call actually viewed). */
  initialPage?: number;
  /** Inline in a tool result: the bar carries `identity` instead of the crumbs, a PDF
   * fills the width and there is no Lineage. */
  embedded?: boolean;
  /** Embedded only: the type icon and name the bar leads with. */
  identity?: ReactNode;
  /** The open conversation, whose recorded artifacts give the file its Lineage. */
  sessionId?: string;
}

export function WorkspaceFileView(props: WorkspaceFileViewProps) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <WorkspaceFileViewContent
      key={`${scope}\u0000${props.workspaceId}\u0000${props.path}`}
      scope={scope}
      {...props}
    />
  );
}

function WorkspaceFileViewContent({
  scope,
  workspaceId,
  path,
  size,
  mediaType,
  initialPage,
  locator,
  embedded = false,
  identity,
  sessionId,
}: WorkspaceFileViewProps & { scope: string }) {
  // A listing's generic octet-stream says nothing: the name decides (a .tex is text), as it
  // does for NetCDF, whose version 4 files are HDF5.
  const detected =
    (mediaType && !NAME_DECIDES.has(mediaType) ? mediaType : '') ||
    inferredWorkspaceMediaType(path);
  const hdf5Viewer = useHdf5ViewerSupported();
  const [previewAnyway, setPreviewAnyway] = useState(false);
  // A large text file past the gate opens at its beginning or its end, as chosen.
  const [textStart, setTextStart] = useState<'head' | 'end'>();
  const [forcedText, setForcedText] = useState(false);
  // A STEP is text and an STL can be listed as text: the name decides, before the text views.
  const cad = cadFormatOf(path);
  const office = officeMediaType(path);
  const html =
    !cad &&
    detected !== 'application/pdf' &&
    !detected.startsWith('image/') &&
    isHtmlFile(path, detected);
  const unknownFormat =
    !cad &&
    !html &&
    !forcedText &&
    detected !== 'application/pdf' &&
    !detected.startsWith('image/') &&
    !isTextMediaType(detected) &&
    !(detected === HDF5_MEDIA_TYPE && hdf5Viewer) &&
    !office;
  const textProbe = useWorkspaceTextProbe({ workspaceId, path, size, enabled: unknownFormat });
  const resolvedMediaType =
    forcedText || (unknownFormat && textProbe.data === true) ? 'text/plain' : detected;
  const text = html || isTextMediaType(resolvedMediaType);
  const source: FileViewerSource = {
    kind: 'workspace',
    workspaceId,
    path,
    mediaType: resolvedMediaType,
    size,
  };
  // The app's own viewers, apart from text: what a plugin's viewer stands beside.
  const clioViewer = Boolean(
    cad ||
      html ||
      office ||
      resolvedMediaType === 'application/pdf' ||
      resolvedMediaType.startsWith('image/') ||
      (resolvedMediaType === HDF5_MEDIA_TYPE && hdf5Viewer),
  );
  const inWorkspace = viewWorkspacePathSchema.safeParse(path).success;
  const chosen = useFileViewer(inWorkspace ? workspaceId : '', fileName(path), clioViewer);
  const pluginFile = useMemo(() => ({ kind: 'workspace_file' as const, path }), [path]);
  // PDFs and images are read whole, so past the inline cap they are offered, not read.
  const tooLarge =
    !previewAnyway &&
    (cad || resolvedMediaType === 'application/pdf' || resolvedMediaType.startsWith('image/')) &&
    size !== undefined &&
    size > INLINE_PREVIEW_MAX_BYTES;
  // Text is read in windows, but past the inline cap nothing is fetched until a window is chosen.
  const textTooLarge =
    text && textStart === undefined && size !== undefined && size > INLINE_PREVIEW_MAX_BYTES;
  const preview = chosen.pending ? (
    <ResourceLoading label={t`Loading ${ph({ name: fileName(path) })}`} />
  ) : chosen.viewer ? (
    <PluginFileView
      file={pluginFile}
      locator={locator}
      onDecline={chosen.decline}
      sessionId={sessionId}
      viewer={chosen.viewer}
      workspaceId={workspaceId}
    />
  ) : unknownFormat && textProbe.isPending ? (
    <ResourceLoading label={t`Loading ${ph({ name: fileName(path) })}`} />
  ) : unknownFormat && textProbe.isError ? (
    <ViewerReadError
      error={textProbe.error.message}
      onRetry={() => void textProbe.refetch()}
      where={path}
    />
  ) : tooLarge ? (
    <ViewerTooLarge onPreview={() => setPreviewAnyway(true)} size={size} source={source} />
  ) : textTooLarge ? (
    <ViewerTooLarge
      onPreview={() => setTextStart('head')}
      onShowEnd={() => setTextStart('end')}
      size={size}
      source={source}
    />
  ) : cad ? (
    <Suspense fallback={<ResourceLoading label={t`Loading ${ph({ name: fileName(path) })}`} />}>
      <WorkspaceCadView format={cad} path={path} source={source} workspaceId={workspaceId} />
    </Suspense>
  ) : resolvedMediaType === 'application/pdf' ? (
    <WorkspacePdfView
      fit={embedded ? 'width' : 'page'}
      initialPage={initialPage}
      path={path}
      workspaceId={workspaceId}
    />
  ) : resolvedMediaType.startsWith('image/') ? (
    <WorkspaceImageView mediaType={resolvedMediaType} path={path} workspaceId={workspaceId} />
  ) : html ? (
    <WorkspaceTextView
      html={{ openOnShow: !embedded }}
      path={path}
      size={size}
      startAtEnd={textStart === 'end'}
      workspaceId={workspaceId}
      mediaType={resolvedMediaType}
    />
  ) : isTextMediaType(resolvedMediaType) ? (
    <WorkspaceTextView
      path={path}
      size={size}
      startAtEnd={textStart === 'end'}
      workspaceId={workspaceId}
      mediaType={resolvedMediaType}
    />
  ) : resolvedMediaType === HDF5_MEDIA_TYPE && hdf5Viewer ? (
    <Suspense fallback={<ResourceLoading label={t`Loading ${ph({ name: fileName(path) })}`} />}>
      {/\.nc$/iu.test(path) ? (
        <WorkspaceNetcdfView
          locator={locator}
          path={path}
          size={size}
          source={source}
          workspaceId={workspaceId}
        />
      ) : (
        <Hdf5ViewerFrame locator={locator} path={path} workspaceId={workspaceId} />
      )}
    </Suspense>
  ) : office ? (
    <WorkspaceDocumentView
      documentView={(artifact) => (
        <ClioDocumentWorkspace
          artifact={artifact}
          fallbackPreview={
            <WorkspaceBinaryView
              mediaType={resolvedMediaType}
              onShowText={() => setForcedText(true)}
              path={path}
              size={size}
              workspaceId={workspaceId}
            />
          }
          unavailablePreview={
            <WorkspaceBinaryView
              mediaType={resolvedMediaType}
              onShowText={() => setForcedText(true)}
              path={path}
              reason={t`It can't run here right now.`}
              size={size}
              title={t`Preview needs the document runtime`}
              workspaceId={workspaceId}
            />
          }
          key={`${scope}\u0000${artifact.id}`}
        />
      )}
      fallback={
        <WorkspaceBinaryView
          mediaType={resolvedMediaType}
          onShowText={() => setForcedText(true)}
          path={path}
          size={size}
          workspaceId={workspaceId}
        />
      }
      noSessionFallback={
        <WorkspaceOfficePreview
          fallback={
            <WorkspaceBinaryView
              mediaType={resolvedMediaType}
              onShowText={() => setForcedText(true)}
              path={path}
              size={size}
              workspaceId={workspaceId}
            />
          }
          fit={embedded ? 'width' : 'page'}
          loading={
            <>
              <PendingZoomControls label={t`PDF zoom`} readout={<PendingPageReadout />} />
              <ResourceLoading label={t`Opening ${ph({ name: fileName(path) })}`} />
            </>
          }
          path={path}
          size={size}
          unavailable={
            <WorkspaceBinaryView
              mediaType={resolvedMediaType}
              onShowText={() => setForcedText(true)}
              path={path}
              reason={t`It can't run here right now.`}
              size={size}
              title={t`Preview needs the document runtime`}
              workspaceId={workspaceId}
            />
          }
          workspaceId={workspaceId}
        />
      }
      loading={
        <>
          <PreparingPdfExport />
          <PendingZoomControls label={t`PDF zoom`} readout={<PendingPageReadout />} />
          <ResourceLoading label={t`Opening ${ph({ name: fileName(path) })}`} />
        </>
      }
      mediaType={office}
      path={path}
      workspaceId={workspaceId}
    />
  ) : (
    <WorkspaceBinaryView
      mediaType={resolvedMediaType}
      onShowText={() => setForcedText(true)}
      path={path}
      size={size}
      workspaceId={workspaceId}
    />
  );
  // A renderer that draws in the browser (a 3D model) declares itself to the host, which
  // gives it comments and the agent's look (FV-D1).
  const hosted = (
    <ClientFileViewHost path={path} workspaceId={workspaceId}>
      {preview}
    </ClientFileViewHost>
  );
  return (
    <FileViewerShell
      source={source}
      showIdentity={!embedded}
      identity={embedded ? identity : undefined}
      tabs={[
        // An Office file reads as its document from first paint, as it will once loaded.
        officeMediaType(path)
          ? { value: 'preview', label: t`Read document`, icon: BookOpenIcon, content: hosted }
          : { value: 'preview', label: t`Preview`, icon: EyeIcon, content: hosted },
        ...(isSvg(resolvedMediaType) && !tooLarge
          ? [
              {
                value: 'source',
                label: t`Source`,
                icon: CodeIcon,
                content: (
                  <WorkspaceTextView
                    mediaType="application/xml"
                    path={path}
                    size={size}
                    workspaceId={workspaceId}
                  />
                ),
              },
            ]
          : []),
      ]}
      lineage={
        embedded ? undefined : (
          <WorkspaceFileLineage path={path} sessionId={sessionId} workspaceId={workspaceId} />
        )
      }
    />
  );
}

const NAME_DECIDES = new Set([
  'application/octet-stream',
  'application/x-netcdf',
  'application/netcdf',
]);

const WorkspaceCadView = lazy(() =>
  import('./cad-file-view').then((module) => ({ default: module.WorkspaceCadView })),
);

const Hdf5ViewerFrame = lazy(() =>
  import('./hdf5-viewer-frame').then((module) => ({ default: module.Hdf5ViewerFrame })),
);

/** Classic NetCDF's magic: "CDF" then version 1, 2 (64-bit offsets) or 5 (CDF-5). */
function isClassicNetcdf(bytes: Uint8Array | undefined) {
  return (
    bytes !== undefined &&
    bytes[0] === 0x43 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x46 &&
    [1, 2, 5].includes(bytes[3] ?? 0)
  );
}

/**
 * A `.nc` is NetCDF-4 (HDF5, read by the array viewer) or classic NetCDF, which it
 * can't read: its first four bytes decide, before the viewer tries the file.
 */
function WorkspaceNetcdfView({
  workspaceId,
  path,
  locator,
  size,
  source,
}: {
  workspaceId: string;
  path: string;
  locator?: string;
  size?: number;
  source: FileViewerSource;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const magic = useQuery({
    queryKey: queryKeys.key('workspace-file-magic', scope, workspaceId, path, size),
    queryFn: ({ signal }) =>
      repository.readWorkspaceFileRange(workspaceId, path, { start: 0, end: 3 }, signal),
    retry: false,
    staleTime: Infinity,
  });
  if (magic.isPending)
    return <ResourceLoading label={t`Loading ${ph({ name: fileName(path) })}`} />;
  if (magic.isError)
    return <ViewerReadError error={magic.error.message} onRetry={() => void magic.refetch()} />;
  if (isClassicNetcdf(magic.data?.subarray(0, 4)))
    return (
      <ViewerNoPreview
        format={t`classic NetCDF`}
        reason={t`This is a classic NetCDF file; the array viewer reads NetCDF-4, which is HDF5.`}
        source={source}
      />
    );
  // NetCDF-4, or a read the viewer reports itself.
  return <Hdf5ViewerFrame locator={locator} path={path} workspaceId={workspaceId} />;
}

function WorkspacePdfView({
  workspaceId,
  path,
  initialPage,
  fit,
}: {
  workspaceId: string;
  path: string;
  initialPage?: number;
  fit: 'page' | 'width';
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const content = useQuery({
    queryKey: queryKeys.workspaceFileBytes(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.readWorkspaceFileBytes(workspaceId, path, signal),
    gcTime: VIEWER_BYTES_GC_TIME_MS,
    structuralSharing: keepEqualBytes,
  });
  return (
    <WorkspaceFileComments
      modes={['text', 'region']}
      path={path}
      regionAnchor={pdfRegionAnchor}
      workspaceId={workspaceId}
    >
      <div className="size-full overflow-hidden">
        <ClioPdfPreview
          bytes={content.data}
          error={content.error?.message}
          fit={fit}
          initialPage={initialPage}
          name={fileName(path)}
          onRetry={() => void content.refetch()}
          pageFacts
        />
      </div>
    </WorkspaceFileComments>
  );
}

function WorkspaceImageView({
  workspaceId,
  path,
  mediaType,
}: {
  workspaceId: string;
  path: string;
  mediaType: string;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const content = useQuery({
    queryKey: queryKeys.workspaceFileBytes(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.readWorkspaceFileBytes(workspaceId, path, signal),
    gcTime: VIEWER_BYTES_GC_TIME_MS,
    structuralSharing: keepEqualBytes,
  });
  return (
    <WorkspaceFileComments
      modes={isSvg(mediaType) ? ['region', 'element'] : ['region']}
      path={path}
      regionAnchor={imageRegionAnchor}
      svg={isSvg(mediaType) ? content.data : undefined}
      workspaceId={workspaceId}
    >
      <ImageResourceView
        bytes={content.data}
        error={content.error?.message}
        mediaType={mediaType}
        name={fileName(path)}
        onRetry={() => void content.refetch()}
      />
    </WorkspaceFileComments>
  );
}

function WorkspaceBinaryView({
  workspaceId,
  path,
  mediaType,
  size,
  reason,
  title,
  onShowText,
}: {
  workspaceId: string;
  path: string;
  mediaType: string;
  size?: number;
  /** Why it has no viewer, before what still works. */
  reason?: string;
  /** The cause, when its viewer can't run here. */
  title?: string;
  /** Promotes the parent viewer into text mode so Copy contents also updates. */
  onShowText?: () => void;
}) {
  const [asText, setAsText] = useState(false);
  return asText ? (
    <WorkspaceTextView path={path} size={size} workspaceId={workspaceId} mediaType="text/plain" />
  ) : (
    <ViewerNoPreview
      onShowText={onShowText ?? (() => setAsText(true))}
      reason={reason}
      source={{ kind: 'workspace', workspaceId, path, mediaType, size }}
      title={title}
    />
  );
}
