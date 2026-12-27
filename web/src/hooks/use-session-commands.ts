import { queryKeys } from '@/lib/query-keys';
import { invalidateQueriesInBackground } from '@/lib/query-invalidation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionActionOrigin } from './use-connection-action-origin';
import { sessionObservabilityQueryKey } from './use-session-observability';

/**
 * Service command discovery and authoritative execution. Without a session
 * (a new-conversation draft) the list is the workspace's; running one needs a session.
 */
export function useSessionCommands(sessionId: string, workspaceId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { endpoint, scope, captureOrigin } = useConnectionActionOrigin();
  const commands = useQuery({
    queryKey: queryKeys.key('commands', endpoint, workspaceId, sessionId),
    queryFn: ({ signal }) => repository.commands(signal, { sessionId, workspaceId }),
    enabled: Boolean(workspaceId),
  });
  const execute = useMutation({
    mutationKey: queryKeys.sessionAction(endpoint, sessionId, 'command'),
    onMutate: captureOrigin,
    mutationFn: ({ commandId, input }: { commandId: string; input: string }) =>
      repository.dispatchCommand(sessionId, commandId, input),
    onSuccess: (_result, _variables, origin) => {
      const targetScope = origin?.scope ?? scope;
      invalidateQueriesInBackground(queryClient, [
        queryKeys.transcript(targetScope, sessionId),
        sessionObservabilityQueryKey(targetScope, sessionId),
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
    run: async (value: { commandId: string; input: string }): Promise<void> => {
      await execute.mutateAsync(value);
    },
  };
}
