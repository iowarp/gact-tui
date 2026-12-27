import { queryKeys } from '@/lib/query-keys';
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from './use-connection-action-origin';
import { sessionObservabilityQueryKey } from './use-session-observability';
import { useRepository } from './use-repository';

/**
 * Server-authorized Undo for the file changes the agent made in one session.
 * `sessionScope` is the conversation on screen, so its pending and failed state stays with it.
 */
export function useSessionDiffActions(sessionScope = '') {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const {
    scope: connectionOriginScope,
    endpoint,
    captureOrigin,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();

  const refresh = async (
    target: { sessionId: string; workspaceId: string },
    origin?: ConnectionActionOrigin,
  ) => {
    const targetScope = origin?.scope ?? connectionOriginScope;
    const targetEndpoint = origin?.endpoint ?? endpoint;
    const invalidations: Promise<unknown>[] = [
      queryClient.invalidateQueries({
        queryKey: queryKeys.key(
          ...sessionObservabilityQueryKey(targetScope, target.sessionId),
          'diffs',
        ),
      }),
    ];
    if (canInvalidateEndpointCache(origin)) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('workspace-files', targetEndpoint, target.workspaceId),
        }),
      );
    }
    await Promise.all(invalidations);
  };

  const undoKey = [
    ...queryKeys.sessionAction(endpoint, sessionScope, 'undo-diff'),
    connectionOriginScope,
  ] as const;
  const undo = useMutation({
    mutationKey: undoKey,
    onMutate: captureOrigin,
    mutationFn: (target: { sessionId: string; workspaceId: string; changeId: string }) =>
      repository.revertSessionDiff(target.sessionId, target.changeId),
    onSuccess: async (_result, target, origin) => refresh(target, origin),
  });
  // Read the outcome from the mutation cache, not the observer: a conversation
  // switch resets the observer, and an Undo that finishes while another
  // conversation is open must still show its result on return.
  const undoRuns = useMutationState({
    filters: { mutationKey: undoKey, exact: true },
    select: (mutation) => mutation.state,
  });
  const lastUndo = undoRuns.at(-1);

  return {
    undo,
    undoPending: lastUndo?.status === 'pending',
    undoError: lastUndo?.status === 'error' ? lastUndo.error : null,
  };
}
