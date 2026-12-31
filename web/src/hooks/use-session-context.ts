import { reportFailure } from '@/lib/behavior-refusal';
import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ContextSnapshot } from '@clio/core/v3';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/query-keys';
import {
  beginQueryWrite,
  finishQueryWriteError,
  finishQueryWriteSuccess,
  useQueryWriteState,
} from '@/lib/query-write-ownership';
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
  const {
    scope: connectionOriginScope,
    captureOrigin,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  const contextKey = queryKeys.sessionContextState(connectionOriginScope, sessionId, scope);
  const compactWriteKey = [...contextKey, 'compact'] as const;
  const preferencesWriteState = useQueryWriteState(queryClient, contextKey);
  const compactWriteState = useQueryWriteState(queryClient, compactWriteKey);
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
        queryKey: queryKeys.sessionContextState(connectionOriginScope, sessionId, scope),
      });
  }, [canLoad, settledRuns, queryClient, connectionOriginScope, sessionId, scope]);
  const state = useQuery({
    queryKey: contextKey,
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.contextState(sessionId, scope, signal)),
    enabled: canLoad,
  });
  // The conversation shows a running compaction in place ("Summarizing
  // context", then its summary or typed error), so the request itself only
  // reports what the stream cannot: a refusal or a failed request.
  const compact = useMutation({
    onMutate: () => {
      const origin = captureOrigin();
      const targetKey = queryKeys.sessionContextState(origin.scope, sessionId, scope);
      const ticket = beginQueryWrite(queryClient, [...targetKey, 'compact']);
      return { origin, sessionId, agentScope: scope, targetKey, ticket };
    },
    mutationFn: () => repository.compactSession(sessionId, scope),
    onSuccess: async (result, _variables, context) => {
      const targetScope = context?.origin.scope ?? connectionOriginScope;
      const targetSessionId = context?.sessionId ?? sessionId;
      const targetKey =
        context?.targetKey ??
        queryKeys.sessionContextState(targetScope, targetSessionId, context?.agentScope ?? scope);
      const isLatest = context
        ? finishQueryWriteSuccess(queryClient, context.ticket)
        : true;
      if (isLatest && !result.compacted && canInvalidateEndpointCache(context?.origin))
        toast.info(t`Context was not compacted`, {
          description: result.reason ?? t`The service did not report a reason.`,
        });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: targetKey,
        }),
        queryClient.invalidateQueries({
          queryKey: sessionObservabilityQueryKey(targetScope, targetSessionId),
        }),
      ]);
    },
    onError: (error, _variables, context) => {
      const isLatest = context
        ? finishQueryWriteError(queryClient, context.ticket, error.message, {
            retainError: false,
          })
        : true;
      if (isLatest && canInvalidateEndpointCache(context?.origin)) {
        reportFailure(t`Context could not be compacted`, error);
      }
    },
  });
  const compactionRunning = useLiveStore((live) =>
    Object.values(live.entities.compactions).some(
      (compaction) => compaction.session_id === sessionId && compaction.status !== 'failed',
    ),
  );
  const preferences = useMutation({
    onMutate: () => {
      const origin = captureOrigin();
      const targetKey = queryKeys.sessionContextState(origin.scope, sessionId, scope);
      const ticket = beginQueryWrite(queryClient, targetKey);
      return { origin, targetKey, ticket };
    },
    mutationFn: (input: { automatic_compaction?: boolean; autocompact_pct?: number }) =>
      repository.updateContextPreferences(sessionId, input),
    onSuccess: async (updated, _variables, context) => {
      const targetKey = context?.targetKey ?? contextKey;
      const applyWrite = () => {
        queryClient.setQueryData<ContextSnapshot>(targetKey, (current) =>
          current
            ? {
                ...current,
                autocompact_enabled: updated.automatic_compaction,
                autocompact_pct: updated.autocompact_pct,
              }
            : current,
        );
      };
      const isLatest = context
        ? finishQueryWriteSuccess(queryClient, context.ticket, applyWrite)
        : (applyWrite(), true);
      if (!isLatest) return;
      await queryClient.invalidateQueries({
        queryKey: targetKey,
      });
      if (canInvalidateEndpointCache(context?.origin)) {
        toast.success(t`Context controls updated`);
      }
    },
    onError: (error, _variables, context) => {
      const isLatest = context
        ? finishQueryWriteError(queryClient, context.ticket, error.message, {
            retainError: false,
          })
        : true;
      if (isLatest && canInvalidateEndpointCache(context?.origin)) {
        toast.error(t`Context controls could not be updated`, { description: error.message });
      }
    },
  });
  return {
    compact,
    /** A compaction request is in flight or one is running for this session. */
    compactPending: compactWriteState?.status === 'pending' || compactionRunning,
    preferences,
    preferencesPending: preferencesWriteState?.status === 'pending',
    state,
  };
}
