import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ContextSnapshot } from '@clio/core/v3';
import { toast } from 'sonner';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { useLiveStore } from '@/store/live-store';
import { useConnectionActionOrigin } from './use-connection-action-origin';
import { useRepository } from './use-repository';
import { sessionObservabilityQueryKey } from './use-session-observability';
import { t } from '@lingui/core/macro';

/** Selected agent context plus server-owned compaction controls. */
export function useSessionContext(
  sessionId: string,
  scope: string,
  enabled = true,
  loading: SessionResourceLoading = {},
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const {
    scope: connectionOriginScope,
    captureOrigin,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  const canLoad = Boolean(enabled && sessionId && scope && loading.enabled !== false);
  const settledRuns = useLiveStore((live) =>
    Object.values(live.entities.runs)
      .filter((run) => run.session_id === sessionId && run.completed_at)
      .map((run) => `${run.id}:${run.completed_at}`)
      .sort()
      .join('|'),
  );
  useEffect(() => {
    if (canLoad && settledRuns)
      void queryClient.invalidateQueries({
        queryKey: queryKeys.sessionContextState(settings.endpoint, sessionId, scope),
      });
  }, [canLoad, settledRuns, queryClient, settings.endpoint, sessionId, scope]);
  const state = useQuery({
    queryKey: queryKeys.sessionContextState(settings.endpoint, sessionId, scope),
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.contextState(sessionId, scope, signal)),
    enabled: canLoad,
  });
  // The conversation shows a running compaction in place ("Summarizing
  // context", then its summary or typed error), so the request itself only
  // reports what the stream cannot: a refusal or a failed request.
  const compact = useMutation({
    onMutate: captureOrigin,
    mutationFn: () => repository.compactSession(sessionId, scope),
    onSuccess: async (result, _variables, origin) => {
      if (!result.compacted && canInvalidateEndpointCache(origin))
        toast.info(t`Context was not compacted`, {
          description: result.reason ?? t`The service did not report a reason.`,
        });
      const targetScope = origin?.scope ?? connectionOriginScope;
      const targetEndpoint = origin?.endpoint ?? settings.endpoint;
      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: sessionObservabilityQueryKey(targetScope, sessionId),
        }),
      ];
      if (canInvalidateEndpointCache(origin)) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionContextState(targetEndpoint, sessionId, scope),
          }),
        );
      }
      await Promise.all(invalidations);
    },
    onError: (error) =>
      toast.error(t`Context could not be compacted`, { description: error.message }),
  });
  const compactionRunning = useLiveStore((live) =>
    Object.values(live.entities.compactions).some(
      (compaction) => compaction.session_id === sessionId && compaction.status !== 'failed',
    ),
  );
  const preferences = useMutation({
    mutationFn: (input: { automatic_compaction?: boolean; autocompact_pct?: number }) =>
      repository.updateContextPreferences(sessionId, input),
    onSuccess: async (updated) => {
      queryClient.setQueryData<ContextSnapshot>(
        queryKeys.sessionContextState(settings.endpoint, sessionId, scope),
        (current) =>
          current
            ? {
                ...current,
                autocompact_enabled: updated.automatic_compaction,
                autocompact_pct: updated.autocompact_pct,
              }
            : current,
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.sessionContextState(settings.endpoint, sessionId, scope),
      });
      toast.success(t`Context controls updated`);
    },
    onError: (error) =>
      toast.error(t`Context controls could not be updated`, { description: error.message }),
  });
  return {
    compact,
    /** A compaction request is in flight or one is running for this session. */
    compactPending: compact.isPending || compactionRunning,
    preferences,
    state,
  };
}
