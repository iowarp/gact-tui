import { extractClosedViewRecord, TransportError } from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ChevronDownIcon, ChevronRightIcon, FileX2Icon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { lazyExport } from '@/lib/lazy-export';
import { queryKeys } from '@/lib/query-keys';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { artifactDetailVersionEntity } from '@/lib/session-artifacts';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingFeedback } from './loading-feedback';
import type { ClioArtifactCardProps } from './artifact-card';
import { plural, t } from '@lingui/core/macro';

const ClosedViewCard = lazyExport(() => import('./closed-view-card'), 'ClosedViewCard');
const ClioArtifactCard = lazyExport(() => import('./artifact-card'), 'ClioArtifactCard');
const ClioArtifactAttachments = lazyExport(() => import('./artifact-card'), 'ClioArtifactAttachments');

function isArtifactNotFound(error: unknown): boolean {
  if (error instanceof TransportError) {
    return (
      error.status === 404 ||
      error.code === 'not_found' ||
      error.code === 'artifact_not_found' ||
      error.code === 'reference_not_found'
    );
  }
  return false;
}

function isArtifactRetryable(error: unknown): boolean {
  if (!error) return false;
  if (isArtifactNotFound(error)) return false;
  if (error instanceof TransportError) {
    if (error.status === 401 || error.status === 403 || error.status === 410) return false;
    return error.status === undefined || error.status >= 500 || error.status === 408 || error.status === 429;
  }
  return true;
}

function unavailableReason(error: unknown): string {
  if (!error || isArtifactNotFound(error)) {
    return t`This saved file is no longer in this workspace’s store.`;
  }
  if (error instanceof TransportError && (error.status === 401 || error.status === 403)) {
    return t`Access to this saved file was refused.`;
  }
  return t`This saved file could not be loaded right now.`;
}

function UnavailableArtifactRow({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const closedView = error instanceof TransportError ? extractClosedViewRecord(error.details) : undefined;
  if (closedView) return <ClosedViewCard record={closedView} />;
  const retryable = Boolean(onRetry) && isArtifactRetryable(error);
  return (
    <div
      className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm"
      data-slot="unavailable-artifact"
    >
      <div className="flex min-w-0 items-start gap-2">
        <FileX2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-foreground">{t`Saved file unavailable`}</span>
          <span className="text-xs text-muted-foreground">{unavailableReason(error)}</span>
        </div>
      </div>
      {retryable ? (
        <Button onClick={onRetry} size="sm" type="button" variant="outline">
          <RetryIcon aria-hidden="true" />
          {t`Retry`}
        </Button>
      ) : null}
    </div>
  );
}

/** Fetch a just-announced reference while the session registry snapshot catches up. */
export function ReferencedArtifact({
  artifactId,
  sessionId,
  onOpen,
}: {
  artifactId: string;
  sessionId: string;
  onOpen?: ClioArtifactCardProps['onOpen'];
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const detail = useQuery({
    queryKey: queryKeys.key('artifact-detail', settings.endpoint, artifactId),
    queryFn: ({ signal }) => repository.artifactDetail(artifactId, signal),
    retry: (failures, error) => failures < 2 && isArtifactRetryable(error),
  });
  if (detail.isPending) {
    return (
      <LoadingFeedback label={t`Loading saved file…`} variant="skeleton">
        <Skeleton className="h-12 w-full rounded-lg" />
      </LoadingFeedback>
    );
  }
  const version = detail.data?.artifact.versions.find((item) => item.artifact_id === artifactId);
  if (detail.data && version) {
    return (
      <ClioArtifactCard
        artifact={artifactDetailVersionEntity(detail.data, artifactId, sessionId)}
        onOpen={onOpen}
        preview={false}
        presentation="response"
      />
    );
  }
  return <UnavailableArtifactRow error={detail.error} onRetry={() => void detail.refetch()} />;
}

/**
 * Fetch a consecutive run of unresolved artifact references and collapse 2+
 * unavailable items into one calm, expandable neutral row instead of a stack
 * of repeated failure cards.
 */
export function ReferencedArtifactGroup({
  artifactIds,
  sessionId,
  onOpen,
}: {
  artifactIds: readonly string[];
  sessionId: string;
  onOpen?: ClioArtifactCardProps['onOpen'];
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [expanded, setExpanded] = useState(false);

  const queries = useQueries({
    queries: artifactIds.map((artifactId) => ({
      queryKey: queryKeys.key('artifact-detail', settings.endpoint, artifactId),
      queryFn: ({ signal }: { signal: AbortSignal }) => repository.artifactDetail(artifactId, signal),
      retry: (failures: number, error: unknown) => failures < 2 && isArtifactRetryable(error),
    })),
  });

  if (artifactIds.length === 1 && artifactIds[0]) {
    return <ReferencedArtifact artifactId={artifactIds[0]} sessionId={sessionId} onOpen={onOpen} />;
  }

  const resolved: Array<{ artifactId: string; data: NonNullable<(typeof queries)[number]['data']> }> = [];
  const unavailable: Array<{ artifactId: string; error: unknown; refetch: () => void }> = [];
  let pendingCount = 0;

  queries.forEach((query, index) => {
    const artifactId = artifactIds[index];
    if (!artifactId) return;
    if (query.isPending) {
      pendingCount += 1;
      return;
    }
    const version = query.data?.artifact.versions.find((item) => item.artifact_id === artifactId);
    if (query.data && version) {
      resolved.push({ artifactId, data: query.data });
    } else {
      unavailable.push({
        artifactId,
        error: query.error,
        refetch: () => void query.refetch(),
      });
    }
  });

  const retryableUnavailable = unavailable.filter((item) => isArtifactRetryable(item.error));
  const summaryTitle = plural(unavailable.length, {
    one: '# saved file unavailable',
    other: '# saved files unavailable',
  });

  return (
    <div className="grid min-w-0 gap-2">
      {resolved.length > 0 ? (
        <ClioArtifactAttachments
          artifacts={resolved.map(({ artifactId, data }) =>
            artifactDetailVersionEntity(data, artifactId, sessionId),
          )}
          onOpen={onOpen}
        />
      ) : null}
      {pendingCount > 0 ? (
        <LoadingFeedback label={t`Loading saved files…`} variant="skeleton">
          <Skeleton className="h-12 w-full rounded-lg" />
        </LoadingFeedback>
      ) : null}
      {unavailable.length === 1 && unavailable[0] ? (
        <UnavailableArtifactRow error={unavailable[0].error} onRetry={unavailable[0].refetch} />
      ) : null}
      {unavailable.length > 1 ? (
        <div
          className="grid min-w-0 rounded-lg border bg-muted/20 text-sm"
          data-slot="unavailable-artifact-group"
        >
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 py-1.5">
            <button
              aria-expanded={expanded}
              className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => setExpanded((current) => !current)}
              type="button"
            >
              {expanded ? (
                <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              )}
              <FileX2Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium text-foreground">{summaryTitle}</span>
            </button>
            {retryableUnavailable.length > 0 ? (
              <Button
                onClick={() => {
                  for (const item of retryableUnavailable) item.refetch();
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <RetryIcon aria-hidden="true" />
                {t`Retry`}
              </Button>
            ) : null}
          </div>
          {expanded ? (
            <div className="grid gap-1.5 border-t px-3 py-2">
              {unavailable.map((item) => (
                <UnavailableArtifactRow
                  error={item.error}
                  key={item.artifactId}
                  onRetry={item.refetch}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
