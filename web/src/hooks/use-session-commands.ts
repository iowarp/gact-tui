import type { AgentDelta, CommandResult } from '@clio/core/v3';
import { resetSessionActivityQueries } from '@/lib/conditional-poll';
import { queryKeys } from '@/lib/query-keys';
import { invalidateQueriesInBackground } from '@/lib/query-invalidation';
import { retireReloadTranscript } from '@/lib/session-reload-cache';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionActionOrigin } from './use-connection-action-origin';
import { invalidateFlowRunsForHistoryRestore, knownParentSessionId } from './use-flow-run';
import { sessionObservabilityQueryKey } from './use-session-observability';

/**
 * Service command discovery and authoritative execution. Without a session
 * (a new-conversation draft) the list is that of the agent chosen for it, `draft`, by default
 * the agent new conversations have; running one needs a session.
 */
export function useSessionCommands(
  sessionId: string,
  workspaceId: string,
  draft?: { agentRef?: string; agentDelta?: AgentDelta },
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { endpoint, scope, captureOrigin, isOriginConnection } = useConnectionActionOrigin();
  const commands = useQuery({
    queryKey: queryKeys.key('commands', endpoint, workspaceId, sessionId, JSON.stringify(draft)),
    queryFn: ({ signal }) => repository.commands(signal, { sessionId, workspaceId, ...draft }),
    enabled: Boolean(workspaceId),
  });
  const execute = useMutation({
    mutationKey: queryKeys.sessionAction(endpoint, sessionId, 'command'),
    onMutate: () => ({ ...captureOrigin(), sessionId }),
    mutationFn: ({ commandId, input }: { commandId: string; input: string }) =>
      repository.dispatchCommand(sessionId, commandId, input),
    onSuccess: (_result, variables, origin) => {
      const targetScope = origin?.scope ?? scope;
      const targetEndpoint = origin?.endpoint ?? endpoint;
      const targetSessionId = origin?.sessionId ?? sessionId;
      const normalizedCommand = variables.commandId.replace(/^\//u, '').trim().toLowerCase();
      if (normalizedCommand === 'clear') {
        retireReloadTranscript(
          targetScope,
          targetSessionId,
          queryClient.getQueryData(queryKeys.transcriptPage(targetScope, targetSessionId)),
        );
        void resetSessionActivityQueries(queryClient, targetEndpoint, targetSessionId, {
          scope: targetScope,
          includeFamilyProvenance: true,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(targetScope, targetSessionId),
          predicate: (query) => query.queryKey[3] !== 'processes',
        });
        void invalidateFlowRunsForHistoryRestore(queryClient, targetScope, {
          sessionId: targetSessionId,
          parentSessionId: knownParentSessionId(
            queryClient,
            targetEndpoint,
            targetSessionId,
            isOriginConnection(origin),
          ),
        });
        invalidateQueriesInBackground(queryClient, [
          queryKeys.transcript(targetScope, targetSessionId),
          queryKeys.allSessionReads(targetEndpoint),
          queryKeys.sessionArtifacts(targetScope, targetSessionId),
          queryKeys.sessionContext(targetScope, targetSessionId),
        ]);
        return;
      }
      invalidateQueriesInBackground(queryClient, [
        queryKeys.transcript(targetScope, targetSessionId),
        sessionObservabilityQueryKey(targetScope, targetSessionId),
      ]);
    },
  });
  return {
    commands: commands.data ?? [],
    /** Whether `commands` is the agent's list yet, so an empty one can say why. */
    commandsState: commands.isError
      ? ('failed' as const)
      : commands.isPending
        ? ('loading' as const)
        : ('ready' as const),
    isPending: execute.isPending,
    run: async (value: { commandId: string; input: string }): Promise<CommandResult | undefined> =>
      (await execute.mutateAsync(value)).result,
  };
}
