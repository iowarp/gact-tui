import type {
  ResourceDeliveryRecord,
  WorkspaceResource,
  WorkspaceResourceProcessing,
  OpenedViewFile,
} from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import {
  BracesIcon,
  EyeIcon,
  FilesIcon,
  GitBranchIcon,
  FileInputIcon,
  ScanSearchIcon,
  SendIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useCallback, useContext, useMemo, useState } from 'react';
import { Attachment, AttachmentPreview } from '@/components/ai-elements/attachments';
import {
  Timeline,
  TimelineContent,
  TimelineDate,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
} from '@/components/reui/timeline';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { Badge } from '@clio/view-kit/react/badge';
import { Button } from '@clio/view-kit/react/button';
import { ScrollArea } from '@clio/view-kit/react/scroll-area';
import { useObjectUrl } from '@clio/view-kit/react/use-object-url';
import { useRepository } from '@/hooks/use-repository';
import { formatResourceSize } from '@clio/view-kit/react/format';
import { isTextApplication, isTextMediaType } from '@/lib/media-types';
import { queryKeys } from '@/lib/query-keys';
import { ACTIVE_SESSION_POLL_MS, INLINE_PREVIEW_MAX_BYTES } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  deliveryRepresentationLabel,
  processingFailureText,
  processingRefreshFailed,
  processingStateLabel,
} from './resource-processing-presentation';
import { ClioPdfPreview } from './pdf-preview';
import {
  ResourceLoading,
  ResourceUnavailable,
  ViewerNoPreview,
  ViewerReadError,
  ViewerTooLarge,
} from './resource-states';
import { ImageResourceView, TextResourceView } from './resource-viewers';
import { WorkspaceResourceDerivativesView } from './workspace-resource-derivatives';
import { PluginFileView } from './plugin-view/plugin-file-view';
import { WorkbenchOpen } from './plugin-view/requests/open';
import {
  clioViewerOf,
  detectedMediaType,
  useFileViewers,
  type ClioViewer,
} from './viewer-registry';
import { FileViewerShell } from './file-viewer-shell';
import { useRememberedView } from './remembered-view';
import { AttachmentPreviewCarousel } from './attachment-preview-carousel';
import { AttachedFolderIcon, hostFolderOf, resourceDisplayName } from './host-folder';
import { HostFolderView } from './host-folder-view';
import { t, ph } from '@lingui/core/macro';
import { formatDateTime } from '@clio/view-kit/react/locale-format';

interface WorkspaceResourceViewProps {
  resource: WorkspaceResource;
  workspaceId: string;
  /** The open conversation, which a plugin's viewer is opened in. */
  sessionId?: string;
}

interface WorkspaceResourceCarouselProps extends WorkspaceResourceViewProps {
  resources: readonly WorkspaceResource[];
}

/** Opens one message's attachments as a synchronized preview and thumbnail carousel. */
export function WorkspaceResourceCarousel({
  resource,
  resources,
  sessionId,
  workspaceId,
}: WorkspaceResourceCarouselProps) {
  const carouselResources = useMemo(() => {
    const unique = new Map<string, WorkspaceResource>();
    for (const candidate of resources) {
      if ((candidate.workspace_id || workspaceId) === workspaceId)
        unique.set(candidate.id, candidate);
    }
    unique.set(resource.id, resource);
    return [...unique.values()];
  }, [resource, resources, workspaceId]);
  const [selectedId, setSelectedId] = useState(resource.id);
  const selectedResource =
    carouselResources.find((candidate) => candidate.id === selectedId) ?? resource;
  const items = useMemo(
    () =>
      carouselResources.map((candidate) => ({
        id: candidate.id,
        label: resourceDisplayName(candidate),
        renderPreview: () => (
          <div className="size-full min-h-0 overflow-hidden">
            <WorkspaceResourceView
              besideControls={carouselResources.length > 1}
              resource={candidate}
              sessionId={sessionId}
              workspaceId={workspaceId}
            />
          </div>
        ),
        renderThumbnail: () => (
          <WorkspaceResourceThumbnail resource={candidate} workspaceId={workspaceId} />
        ),
      })),
    [carouselResources, sessionId, workspaceId],
  );

  return (
    <AttachmentPreviewCarousel
      className="h-full min-h-0"
      items={items}
      onValueChange={setSelectedId}
      value={selectedResource.id}
    />
  );
}

function WorkspaceResourceThumbnail({ resource, workspaceId }: WorkspaceResourceViewProps) {
  if (hostFolderOf(resource)) return <HostFolderThumbnail name={resourceDisplayName(resource)} />;
  return <UploadedResourceThumbnail resource={resource} workspaceId={workspaceId} />;
}

/** A folder has no picture: its icon and name, so several folders stay apart. */
function HostFolderThumbnail({ name }: { name: string }) {
  return (
    <div className="flex aspect-square size-full flex-col items-center justify-center gap-1 overflow-hidden rounded-md bg-muted/50 p-1.5">
      <AttachedFolderIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="w-full truncate text-center text-[0.625rem] leading-tight">{name}</span>
    </div>
  );
}

function UploadedResourceThumbnail({ resource, workspaceId }: WorkspaceResourceViewProps) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const mediaType = resource.detected_mime || resource.claimed_mime;
  const preview = useQuery({
    queryKey: queryKeys.workspaceResourcePreview(
      settings.endpoint,
      workspaceId,
      resource.id,
      resource.revision,
    ),
    queryFn: ({ signal }) => repository.resourcePreview(workspaceId, resource.id, signal),
    enabled: resource.state === 'ready' && mediaType.startsWith('image/'),
  });
  const previewUrl = useObjectUrl(preview.data, mediaType);

  return (
    <Attachment
      className="size-full"
      data={{
        filename: resourceDisplayName(resource),
        id: resource.id,
        mediaType,
        type: 'file',
        url: previewUrl ?? '',
      }}
      data-hint={resourceDisplayName(resource)}
    >
      <AttachmentPreview />
    </Attachment>
  );
}

/** Renders one workspace resource: an attached folder as a folder, anything else as its upload. */
export function WorkspaceResourceView({
  besideControls,
  resource,
  sessionId,
  workspaceId,
}: WorkspaceResourceViewProps & {
  /** The carousel's arrows sit over this view's sides, so a folder's rows keep clear of them. */
  besideControls?: boolean;
}) {
  const folder = hostFolderOf(resource);
  if (folder)
    return (
      <HostFolderView
        besideControls={besideControls}
        folder={folder}
        resource={resource}
        workspaceId={workspaceId}
      />
    );
  return (
    <UploadedResourceView resource={resource} sessionId={sessionId} workspaceId={workspaceId} />
  );
}

/** The app's own viewers that show an upload; the others need its file in a workspace. */
const UPLOAD_VIEWERS: ReadonlySet<ClioViewer> = new Set([
  'diagram',
  'image',
  'markdown',
  'media',
  'notebook',
  'patch',
  'pdf',
  'table',
]);

/** Renders one workspace-owned upload and its structured processing provenance. */
function UploadedResourceView({ resource, sessionId, workspaceId }: WorkspaceResourceViewProps) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const endpoint = settings.endpoint;
  const [activeTab, setActiveTab] = useRememberedView(`resource:${resource.id}`, 'preview');
  const selectedTab = activeTab === 'source' ? 'preview' : activeTab;
  const mediaType = resource.detected_mime;
  const previewable = isPreviewable(mediaType);
  const clioViewer = clioViewerOf(
    resource.name,
    // The name says what a text is, and a type that says nothing is the name's to decide.
    detectedMediaType(resource.name, mediaType),
    { media: true },
  );
  const pluginFile = useMemo(
    () => (resource.state === 'ready' ? { kind: 'resource' as const, id: resource.id } : undefined),
    [resource.id, resource.state],
  );
  const viewers = useFileViewers({
    workspaceId,
    name: resource.name,
    file: pluginFile,
    clioViewer:
      clioViewer && UPLOAD_VIEWERS.has(clioViewer) && previewable ? clioViewer : undefined,
    sessionId,
  });
  const { plugin, plainText } = viewers;
  // What was attached stays as it was sent. Saved, it is a file in the workspace's folder.
  const openTab = useContext(WorkbenchOpen);
  const onSavedAs = useCallback(
    (file: OpenedViewFile) => openTab?.({ kind: 'workspace-file', path: file.name }, workspaceId),
    [openTab, workspaceId],
  );
  const [previewAnyway, setPreviewAnyway] = useState(false);
  const tooLarge = plainText && !previewAnyway && resource.received_size > INLINE_PREVIEW_MAX_BYTES;
  const preview = useQuery({
    queryKey: queryKeys.workspaceResourcePreview(
      endpoint,
      workspaceId,
      resource.id,
      resource.revision,
    ),
    // The service has a preview only of what it can preview; plain text is any file's own bytes.
    queryFn: ({ signal }) =>
      previewable
        ? repository.resourcePreview(workspaceId, resource.id, signal)
        : repository.resourceContent(workspaceId, resource.id, signal),
    enabled:
      resource.state === 'ready' &&
      !viewers.pending &&
      !plugin &&
      !tooLarge &&
      (plainText || previewable),
  });
  const derivatives = useQuery({
    queryKey: queryKeys.workspaceResourceDerivatives(
      endpoint,
      workspaceId,
      resource.id,
      resource.revision,
    ),
    queryFn: ({ signal }) => repository.resourceDerivatives(workspaceId, resource.id, signal),
    enabled: resource.state === 'ready',
    refetchInterval: (query) =>
      ['submitted', 'processing'].includes(query.state.data?.processor.state ?? '')
        ? ACTIVE_SESSION_POLL_MS
        : false,
  });
  const structure = useQuery({
    queryKey: queryKeys.workspaceResourceStructure(
      endpoint,
      workspaceId,
      resource.id,
      resource.revision,
    ),
    queryFn: ({ signal }) => repository.resourceStructure(workspaceId, resource.id, signal),
    enabled:
      activeTab === 'structure' && Boolean(derivatives.data?.processor.derivatives_available),
    retry: false,
  });
  const deliveries = useQuery({
    queryKey: queryKeys.workspaceResourceDeliveries(endpoint, workspaceId),
    queryFn: ({ signal }) => repository.resourceDeliveries(workspaceId, signal),
    enabled: activeTab === 'provenance',
  });
  const matchingDeliveries = useMemo(
    () => deliveries.data?.filter((record) => record.resource_id === resource.id) ?? [],
    [deliveries.data, resource.id],
  );

  return (
    <section aria-label={t`Resource ${ph({ name: resource.name })}`} className="h-full min-h-0">
      <FileViewerShell
        source={{ kind: 'resource', resource, workspaceId }}
        label={t`Resource views`}
        openWith={viewers.openWith}
        value={selectedTab}
        onValueChange={setActiveTab}
        tabs={[
          {
            value: 'preview',
            label: t`Preview`,
            icon: EyeIcon,
            title: t`Read the original uploaded file`,
            content: viewers.pending ? (
              <ResourceLoading label={t`Loading ${ph({ name: resource.name })}`} />
            ) : plugin && pluginFile ? (
              <PluginFileView
                file={pluginFile}
                onDecline={viewers.decline}
                onSavedAs={onSavedAs}
                sessionId={viewers.sessionId}
                viewer={plugin}
                workspaceId={workspaceId}
              />
            ) : tooLarge ? (
              <ViewerTooLarge
                onPreview={() => setPreviewAnyway(true)}
                size={resource.received_size}
                source={{ kind: 'resource', resource, workspaceId }}
              />
            ) : (
              <ResourcePreview
                bytes={preview.data}
                error={preview.error?.message}
                onRetry={() => void preview.refetch()}
                plainText={plainText}
                resource={resource}
                workspaceId={workspaceId}
              />
            ),
          },
          {
            value: 'structure',
            label: t`Structure`,
            icon: BracesIcon,
            title: t`Browse parsed sections and tables`,
            content: (
              <StructuredResourceView
                error={structure.error?.message}
                loading={structure.isPending && derivatives.data?.processor.derivatives_available}
                processing={derivatives.data?.processor}
                resource={resource}
                structure={structure.data?.collections}
                workspaceId={workspaceId}
              />
            ),
          },
          {
            value: 'derivatives',
            secondary: true,
            label: t`Derivatives`,
            icon: FilesIcon,
            title: t`Inspect converted representations`,
            content: (
              <WorkspaceResourceDerivativesView
                derivatives={derivatives.data?.derivatives ?? []}
                error={derivatives.error?.message}
                pending={derivatives.isLoading}
                processing={derivatives.data?.processor}
                resourceId={resource.id}
                workspaceId={workspaceId}
              />
            ),
          },
          {
            value: 'provenance',
            secondary: true,
            label: t`Provenance`,
            icon: GitBranchIcon,
            title: t`Trace upload, processing, and model delivery`,
            content: (
              <ResourceProvenance
                deliveries={matchingDeliveries}
                error={deliveries.error?.message}
                pending={deliveries.isLoading}
                processing={derivatives.data?.processor}
                resource={resource}
              />
            ),
          },
        ]}
      />
    </section>
  );
}
function ResourcePreview({
  bytes,
  error,
  onRetry,
  plainText,
  resource,
  workspaceId,
}: {
  bytes?: Uint8Array;
  error?: string;
  onRetry: () => void;
  /** Its text as it is, whatever its type. */
  plainText: boolean;
  resource: WorkspaceResource;
  workspaceId: string;
}) {
  if (resource.state === 'uploading') {
    const progress = resource.declared_size
      ? Math.round((resource.received_size / resource.declared_size) * 100)
      : 0;
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="w-full max-w-sm space-y-3 text-center">
          <p className="text-sm font-medium">{t`Uploading ${progress}%`}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {t`${ph({ received: formatResourceSize(resource.received_size) })} of ${ph({ declared: formatResourceSize(resource.declared_size) })}`}
          </p>
        </div>
      </div>
    );
  }
  if (resource.state !== 'ready') {
    return (
      <ResourceUnavailable
        detail={resource.failure || t`The service could not make this resource available.`}
        kind={resource.state === 'failed' ? 'error' : 'unavailable'}
        label={resource.state === 'quarantined' ? t`Resource quarantined` : t`Resource unavailable`}
      />
    );
  }
  if (!plainText && !isPreviewable(resource.detected_mime)) {
    return <ViewerNoPreview source={{ kind: 'resource', resource, workspaceId }} />;
  }
  if (plainText || isTextMediaType(resource.detected_mime)) {
    return (
      <TextResourceView
        content={bytes ? new TextDecoder().decode(bytes) : undefined}
        error={error}
        mediaType={resource.detected_mime}
        onRetry={onRetry}
        path={resource.name}
        plain={plainText}
      />
    );
  }
  if (resource.detected_mime.startsWith('image/')) {
    return (
      <ImageResourceView
        bytes={bytes}
        error={error}
        mediaType={resource.detected_mime}
        name={resource.name}
        onRetry={onRetry}
      />
    );
  }
  if (resource.detected_mime === 'application/pdf') {
    // Ahead of the object-URL branch below: the PDF viewer reads the bytes
    // directly, and a blob copy of a whole document is a second copy nothing
    // reads.
    return (
      <div className="size-full overflow-hidden">
        <ClioPdfPreview
          bytes={bytes}
          error={error}
          name={resource.name}
          onRetry={onRetry}
          pageFacts
        />
      </div>
    );
  }
  return (
    <NativeMediaPreview
      bytes={bytes}
      error={error}
      onRetry={onRetry}
      resource={resource}
      workspaceId={workspaceId}
    />
  );
}

function NativeMediaPreview({
  bytes,
  error,
  onRetry,
  resource,
  workspaceId,
}: {
  bytes?: Uint8Array;
  error?: string;
  onRetry: () => void;
  resource: WorkspaceResource;
  workspaceId: string;
}) {
  const url = useObjectUrl(bytes, resource.detected_mime);
  if (error) return <ViewerReadError error={error} onRetry={onRetry} />;
  if (!url)
    return <ResourceLoading className="p-4" label={t`Loading ${ph({ name: resource.name })}`} />;
  if (resource.detected_mime.startsWith('video/')) {
    return <video className="size-full bg-media-backdrop object-contain" controls src={url} />;
  }
  if (resource.detected_mime.startsWith('audio/')) {
    return (
      <div className="grid h-full place-items-center p-6">
        <audio className="w-full max-w-xl" controls src={url} />
      </div>
    );
  }
  return <ViewerNoPreview source={{ kind: 'resource', resource, workspaceId }} />;
}

function StructuredResourceView({
  error,
  loading,
  processing,
  resource,
  structure,
  workspaceId,
}: {
  error?: string;
  loading?: boolean;
  processing?: WorkspaceResourceProcessing;
  resource: WorkspaceResource;
  structure?: Record<string, number>;
  workspaceId: string;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [selection, setSelection] = useState<{ collection: string; index: number }>();
  const firstCollection = Object.keys(structure ?? {})[0];
  const activeSelection =
    selection && selection.collection in (structure ?? {})
      ? selection
      : firstCollection
        ? { collection: firstCollection, index: 0 }
        : undefined;
  const node = useQuery({
    queryKey: queryKeys.workspaceResourceStructureNode(
      settings.endpoint,
      workspaceId,
      resource.id,
      activeSelection?.collection,
      activeSelection?.index,
    ),
    queryFn: ({ signal }) =>
      repository.resourceStructureNode(
        workspaceId,
        resource.id,
        activeSelection?.collection ?? '',
        activeSelection?.index ?? 0,
        signal,
      ),
    enabled: Boolean(activeSelection),
  });
  // A derivative that already exists is readable whatever the latest run did,
  // which is exactly what the attachment's own availability text promises. Only
  // the absence of any derivative makes this view unavailable.
  if (!processing?.derivatives_available) {
    return (
      <div className="grid h-full place-items-center p-4">
        <div className="max-w-sm space-y-3 text-center">
          <BracesIcon aria-hidden="true" className="mx-auto size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{t`Structured document view is not ready`}</p>
          <p className="text-xs text-muted-foreground">
            {processing?.state === 'processing' || processing?.state === 'submitted'
              ? t`Processing ${ph({ percent: Math.round(processing.progress) })}%`
              : processingFailureText(processing) ||
                error ||
                t`Use Reprocess in Derivatives when a document processor is available.`}
          </p>
        </div>
      </div>
    );
  }
  if (loading) {
    return <ResourceLoading className="p-4" label={t`Loading document structure`} />;
  }
  if (error) {
    return <ResourceUnavailable detail={error} label={t`Document structure unavailable`} />;
  }
  if (!Object.keys(structure ?? {}).length) {
    return (
      <ResourceUnavailable
        detail={t`The processor completed without publishing any structured collections for this document.`}
        label={t`No document structure`}
      />
    );
  }
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <StaleStructureBanner processing={processing} />
      <div className="grid min-h-0 grid-cols-[minmax(9rem,0.32fr)_1fr]">
        <ScrollArea className="border-r p-2">
          <div className="mb-2 px-2">
            <p className="text-xs font-medium">{t`Document structure`}</p>
            <p className="text-[0.625rem] leading-4 text-muted-foreground">
              {t`Parsed collections and their first available node.`}
            </p>
          </div>
          <div className="grid gap-1">
            {Object.entries(structure ?? {}).map(([collection, count]) => (
              <Button
                className="h-auto justify-between px-2 py-1.5"
                key={collection}
                onClick={() => setSelection({ collection, index: 0 })}
                variant={activeSelection?.collection === collection ? 'secondary' : 'ghost'}
              >
                <span className="truncate">{collection}</span>
                <Badge variant="outline">{count}</Badge>
              </Button>
            ))}
          </div>
        </ScrollArea>
        <ScrollArea className="p-3">
          {activeSelection && node.isPending ? (
            <ResourceLoading label={t`Loading structured node`} />
          ) : null}
          {node.error ? (
            <ResourceUnavailable
              detail={node.error.message}
              label={t`Structured node unavailable`}
            />
          ) : null}
          {node.data ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs">
              {JSON.stringify(node.data.node, null, 2)}
            </pre>
          ) : !node.isPending && !node.error ? (
            <p className="text-sm text-muted-foreground">{t`Choose a structured collection.`}</p>
          ) : null}
        </ScrollArea>
      </div>
    </div>
  );
}

/**
 * States that the structure on screen came from an earlier run, when the latest
 * one failed or was cancelled.
 */
function StaleStructureBanner({ processing }: { processing: WorkspaceResourceProcessing }) {
  if (!processingRefreshFailed(processing)) return null;
  const cancelled = processing.state === 'cancelled';
  return (
    <Alert className="rounded-none border-x-0 border-t-0" role="status">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t`Showing the last completed conversion`}</AlertTitle>
      <AlertDescription>
        <span>
          {cancelled
            ? t`The most recent conversion was cancelled, so this structure is from the run before it.`
            : t`The most recent conversion failed, so this structure is from the run before it.`}
        </span>
        {processingFailureText(processing) ? (
          <span>{processingFailureText(processing)}</span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function ResourceProvenance({
  deliveries,
  error,
  pending,
  processing,
  resource,
}: {
  deliveries: readonly ResourceDeliveryRecord[];
  error?: string;
  /** The delivery records have not arrived, so no absence can be claimed yet. */
  pending?: boolean;
  processing?: WorkspaceResourceProcessing;
  resource: WorkspaceResource;
}) {
  const steps = 2 + (processing ? 1 : 0) + deliveries.length;
  return (
    <ScrollArea className="h-full p-3">
      <header className="mb-4">
        <h3 className="text-sm font-medium">{t`Resource lineage`}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t`How the original upload became structured evidence and reached a model.`}
        </p>
      </header>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <Timeline defaultValue={steps}>
        <TimelineItem step={1}>
          <TimelineIndicator />
          <TimelineSeparator />
          <TimelineDate dateTime={resource.created_at}>
            {formatTime(resource.created_at)}
          </TimelineDate>
          <TimelineHeader>
            <TimelineTitle className="flex items-center gap-2">
              <FileInputIcon aria-hidden="true" className="size-4 text-primary" />
              {t`Uploaded`}
            </TimelineTitle>
          </TimelineHeader>
          <TimelineContent className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{resource.name}</span>
            <span>{formatResourceSize(resource.received_size)}</span>
          </TimelineContent>
        </TimelineItem>
        <TimelineItem step={2}>
          <TimelineIndicator />
          <TimelineSeparator />
          <TimelineDate dateTime={resource.completed_at || resource.updated_at}>
            {formatTime(resource.completed_at || resource.updated_at)}
          </TimelineDate>
          <TimelineHeader>
            <TimelineTitle className="flex items-center gap-2">
              <ScanSearchIcon aria-hidden="true" className="size-4 text-primary" />
              {t`Verified and registered`}
            </TimelineTitle>
          </TimelineHeader>
          <TimelineContent className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{t`Revision ${ph({ revision: resource.revision })}`}</span>
            <span>{resource.detected_mime || t`Type unavailable`}</span>
          </TimelineContent>
        </TimelineItem>
        {processing ? (
          <TimelineItem step={3}>
            <TimelineIndicator />
            <TimelineSeparator />
            <TimelineDate dateTime={processing.updated_at}>
              {formatTime(processing.updated_at)}
            </TimelineDate>
            <TimelineHeader>
              <TimelineTitle>
                {processing.processor
                  ? t`Structured by ${ph({ processor: processing.processor })}`
                  : t`Structured by document processor`}
              </TimelineTitle>
            </TimelineHeader>
            <TimelineContent>
              {processing.state === 'processing'
                ? t`Processing ${ph({ percent: Math.round(processing.progress) })}%`
                : processingStateLabel(processing.state)}
            </TimelineContent>
          </TimelineItem>
        ) : null}
        {deliveries.map((delivery, index) => (
          <TimelineItem key={delivery.id} step={3 + (processing ? 1 : 0) + index}>
            <TimelineIndicator />
            <TimelineSeparator />
            <TimelineDate dateTime={delivery.delivered_at}>
              {formatTime(delivery.delivered_at)}
            </TimelineDate>
            <TimelineHeader>
              <TimelineTitle className="flex items-center gap-2">
                <SendIcon aria-hidden="true" className="size-4 text-primary" />
                {t`Delivered to model`}
              </TimelineTitle>
            </TimelineHeader>
            <TimelineContent>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{delivery.model_id}</span>
                <span>{deliveryRepresentationLabel(delivery.representation)}</span>
              </p>
              {delivery.reason ? <p className="mt-1">{delivery.reason}</p> : null}
              <details className="mt-2 text-[0.625rem]">
                <summary className="w-fit cursor-pointer font-medium">{t`Internal evidence`}</summary>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
                  <dt>{t`Provider`}</dt>
                  <dd>{delivery.provider_id}</dd>
                  <dt>{t`Evidence`}</dt>
                  <dd>{delivery.evidence_source || t`Unavailable`}</dd>
                </dl>
              </details>
            </TimelineContent>
          </TimelineItem>
        ))}
      </Timeline>
      {pending ? (
        <ResourceLoading className="mt-2" label={t`Loading model delivery records`} />
      ) : null}
      {!pending && !deliveries.length && !error ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t`No model delivery has been recorded yet.`}
        </p>
      ) : null}
      <details className="mt-4 rounded-lg border p-3 text-xs">
        <summary className="cursor-pointer font-medium">{t`Integrity and custody`}</summary>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {/* i18n-ignore: the hash algorithm's name */}
          <dt className="text-muted-foreground">SHA-256</dt>
          <dd className="break-all font-mono">{resource.sha256 || t`Unavailable`}</dd>
          <dt className="text-muted-foreground">{t`Detection`}</dt>
          <dd>{resource.detection_source || t`Unavailable`}</dd>
        </dl>
      </details>
    </ScrollArea>
  );
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(date);
}

function isPreviewable(mediaType: string): boolean {
  return (
    mediaType.startsWith('text/') ||
    mediaType.startsWith('image/') ||
    mediaType.startsWith('audio/') ||
    mediaType.startsWith('video/') ||
    mediaType === 'application/pdf' ||
    isTextApplication(mediaType)
  );
}
