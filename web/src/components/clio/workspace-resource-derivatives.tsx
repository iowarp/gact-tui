import type {
  WorkspaceResourceDerivative,
  WorkspaceResourceProcessing,
  WorkspaceResourceProcessingEvent,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  CircleStopIcon,
  EyeIcon,
  FileIcon,
  FileStackIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { RefreshAction } from './refresh-button';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@clio/view-kit/react/badge';
import { Button } from '@clio/view-kit/react/button';
import { ScrollArea } from '@clio/view-kit/react/scroll-area';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { formatResourceSize } from '@clio/view-kit/react/format';
import { isTextMediaType } from '@/lib/media-types';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { processingStateLabel } from './resource-processing-presentation';
import { ClioPdfPreview } from './pdf-preview';
import { ResourceLoading, ResourceUnavailable } from './resource-states';
import { ImageResourceView, TextResourceView } from './resource-viewers';
import { t, ph } from '@lingui/core/macro';

// The native PDF plugin renders a blank pane on WebKitGTK with no fallback, so
// every PDF in the product goes through the same PDF.js viewer.

interface WorkspaceResourceDerivativesViewProps {
  derivatives: readonly WorkspaceResourceDerivative[];
  error?: string;
  /** The service has not answered yet, so nothing here is known to be absent. */
  pending?: boolean;
  processing?: WorkspaceResourceProcessing;
  resourceId: string;
  workspaceId: string;
}

/** Lists versioned structured derivatives and previews one without creating another canvas tab. */
export function WorkspaceResourceDerivativesView({
  derivatives,
  error,
  pending,
  processing,
  resourceId,
  workspaceId,
}: WorkspaceResourceDerivativesViewProps) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();
  const endpoint = settings.endpoint;
  const [selectedId, setSelectedId] = useState<string>();
  const selected = derivatives.find((derivative) => derivative.id === selectedId);
  const reprocess = useMutation({
    mutationFn: () => repository.reprocessResource(workspaceId, resourceId),
    onSuccess: async () => {
      setSelectedId(undefined);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceResourceDerivatives(endpoint, workspaceId, resourceId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceResourceStructure(endpoint, workspaceId, resourceId),
        }),
        // A new run republishes the collections, so the node the structure view
        // is showing came from the previous one.
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceResourceStructureNode(endpoint, workspaceId, resourceId),
        }),
      ]);
      toast.success(t`Document processing started`);
    },
    onError: (mutationError) => toast.error(mutationError.message),
  });
  const cancelProcessing = useMutation({
    onMutate: captureOrigin,
    mutationFn: () => repository.cancelResourceProcessing(workspaceId, resourceId),
    onSuccess: async (_data, _vars, origin) => {
      const target = origin ?? captureOrigin();
      await Promise.all([
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.workspaceResourceDerivatives(
                  target.endpoint,
                  workspaceId,
                  resourceId,
                ),
              }),
            ]
          : []),
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceResources(target.endpoint, target.scope, workspaceId),
        }),
      ]);
      toast.success(t`Document conversion cancelled`);
    },
    onError: (mutationError) => toast.error(mutationError.message),
  });
  const processingActive = processing?.state === 'submitted' || processing?.state === 'processing';
  const hasActivity = Boolean(processing?.events?.length || processing?.message);
  const hasProblem =
    processing?.state === 'failed' ||
    (processing?.events ?? []).some(
      (event) => event.level === 'warning' || event.level === 'error',
    );
  // Existing derivatives replace a clean event log — once you have the
  // output, the informational trail that produced it is noise. A failure or
  // a warning-or-error row is never noise: a reprocess can fail (or log one)
  // on a resource that already has derivatives from an earlier run, and that
  // must still be visible, not hidden behind derivatives this attempt did
  // not produce.
  const showActivity =
    !pending &&
    Boolean(processing) &&
    (processingActive || hasProblem || (derivatives.length === 0 && hasActivity));

  if (error) return <ResourceUnavailable detail={error} label={t`Derivatives unavailable`} />;
  if (selected) {
    return (
      <section
        className="flex h-full min-h-0 flex-col"
        aria-label={t`Preview ${ph({ name: selected.name })}`}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
          <Button
            aria-label={t`Back to derivatives`}
            className="size-8"
            onClick={() => setSelectedId(undefined)}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowLeftIcon aria-hidden="true" />
          </Button>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {selected.name || selected.id}
          </span>
          <Badge variant="outline">{selected.kind || t`Derivative`}</Badge>
        </div>
        <div className="min-h-0 flex-1">
          <DerivativePreview
            derivative={selected}
            resourceId={resourceId}
            workspaceId={workspaceId}
          />
        </div>
      </section>
    );
  }

  return (
    <ScrollArea className="h-full p-3">
      <div className="mb-3 flex items-center gap-2">
        <FileStackIcon aria-hidden="true" className="size-4 text-primary" />
        <span className="text-sm font-medium">{t`Structured processing`}</span>
        <Badge className="ml-auto" variant="outline">
          {pending ? t`Checking…` : processingStateLabel(processing?.state)}
        </Badge>
        {processingActive ? (
          <Button
            aria-label={t`Cancel conversion`}
            className="size-8"
            disabled={cancelProcessing.isPending}
            onClick={() => cancelProcessing.mutate()}
            size="icon-sm"
            data-hint={t`Cancel conversion`}
            variant="ghost"
          >
            <CircleStopIcon aria-hidden="true" />
          </Button>
        ) : null}
        <RefreshAction
          label={t`Reprocess resource`}
          className="size-8"
          refreshing={reprocess.isPending || processingActive}
          onRefresh={() => reprocess.mutateAsync()}
          size="icon-sm"
          variant="ghost"
        />
      </div>
      <div className="grid gap-2">
        {derivatives.map((derivative) => (
          <button
            className="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            key={derivative.id}
            onClick={() => setSelectedId(derivative.id)}
            type="button"
          >
            <FileIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {derivative.name || derivative.id}
              </span>
              <span className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span>{derivative.kind || t`Derivative`}</span>
                <span>{derivative.media_type || t`Type unavailable`}</span>
                {derivative.size === undefined ? null : (
                  <span>{formatResourceSize(derivative.size)}</span>
                )}
              </span>
            </span>
            <EyeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
        {pending ? <ResourceLoading label={t`Loading derivatives`} /> : null}
        {showActivity && processing ? <ConversionActivity processing={processing} /> : null}
        {!pending && !derivatives.length && !showActivity ? (
          <ResourceUnavailable
            detail={t`No derived representations have been recorded for this resource.`}
            label={t`No derivatives`}
          />
        ) : null}
      </div>
    </ScrollArea>
  );
}

function ConversionActivity({ processing }: { processing: WorkspaceResourceProcessing }) {
  const events = [...(processing.events ?? [])].reverse();
  const fallback = processing.message?.trim() ?? '';
  const waiting = processing.state === 'submitted' || processing.state === 'processing';

  return (
    <section aria-label={t`Conversion activity`} className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2">
        <span className="text-sm font-medium">{t`Conversion activity`}</span>
        {processing.progress_kind === 'measured' ? (
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">
            {processing.progress}%
          </span>
        ) : null}
      </div>
      {events.length ? (
        <ol className="divide-y" aria-live="polite">
          {events.map((event) => (
            <ConversionActivityRow event={event} key={`${event.sequence}:${event.created_at}`} />
          ))}
        </ol>
      ) : (
        <p className="px-3 py-3 text-sm text-muted-foreground">
          {fallback ||
            (waiting
              ? t`Waiting for converter activity.`
              : t`No conversion activity was reported.`)}
        </p>
      )}
    </section>
  );
}

function ConversionActivityRow({ event }: { event: WorkspaceResourceProcessingEvent }) {
  const timestamp = formatEventTime(event.created_at);
  const warning = event.level === 'warning' || event.level === 'error';

  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2 text-sm">
      {warning ? (
        <TriangleAlertIcon
          aria-label={event.level === 'error' ? t`Error` : t`Warning`}
          className="mt-0.5 size-3.5 shrink-0 text-destructive"
        />
      ) : (
        <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 break-words">{event.message}</span>
      {event.progress_kind === 'measured' ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {event.progress}%
        </span>
      ) : null}
      {timestamp ? (
        <time
          className="shrink-0 text-xs tabular-nums text-muted-foreground"
          dateTime={event.created_at}
        >
          {timestamp}
        </time>
      ) : null}
    </li>
  );
}

function formatEventTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function DerivativePreview({
  derivative,
  resourceId,
  workspaceId,
}: {
  derivative: WorkspaceResourceDerivative;
  resourceId: string;
  workspaceId: string;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const content = useQuery({
    queryKey: queryKeys.workspaceResourceDerivativeContent(
      settings.endpoint,
      workspaceId,
      resourceId,
      derivative.id,
    ),
    queryFn: ({ signal }) =>
      repository.resourceDerivativeContent(workspaceId, resourceId, derivative.id, signal),
  });
  const mediaType = derivative.media_type || 'application/octet-stream';

  if (content.error) {
    return <ResourceUnavailable detail={content.error.message} label={t`Derivative unavailable`} />;
  }
  if (!content.data) return <ResourceLoading className="p-4" label={t`Loading derivative`} />;
  if (isTextMediaType(mediaType)) {
    return (
      <TextResourceView
        content={new TextDecoder().decode(content.data)}
        path={derivative.name || derivative.id}
      />
    );
  }
  if (mediaType.startsWith('image/')) {
    return (
      <ImageResourceView
        bytes={content.data}
        mediaType={mediaType}
        name={derivative.name || derivative.id}
      />
    );
  }
  if (mediaType === 'application/pdf') {
    const name = derivative.name || derivative.id;
    return (
      <div className="size-full overflow-hidden p-3">
        <ClioPdfPreview bytes={content.data} name={name} />
      </div>
    );
  }
  return (
    <ResourceUnavailable
      detail={t`This derivative is retained and available to bounded tools, but has no safe inline renderer.`}
      label={t`Metadata-only derivative`}
    />
  );
}
