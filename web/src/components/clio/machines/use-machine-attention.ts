import { useQueries } from '@tanstack/react-query';
import type { KnownConnection } from '@/hooks/use-known-connections';
import { createRepository, type ConnectionSettings } from '@/lib/connection';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { isCurrentMachineConnection, machineIdentityKey } from './machine-identity';

/**
 * How many conversations on each other connected machine are waiting on the
 * person. The current machine is left out: its own attention shows in the bell.
 */
export function useMachineAttention(
  connections: readonly KnownConnection[],
  current: Pick<ConnectionSettings, 'endpoint' | 'infrastructure'>,
  isManagedConnection: boolean,
): Record<string, number> {
  const { resolveConnection } = useConnectionSettings();
  const others = connections.filter(
    (connection) =>
      !isCurrentMachineConnection(connection, current, isManagedConnection) &&
      connection.availability?.state === 'healthy',
  );
  const results = useQueries({
    queries: others.map((connection) => {
      const id = machineIdentityKey({ connection, source: connection.source });
      return {
        queryKey: queryKeys.key('machine-attention', connection.endpoint, id),
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const resolved = await resolveConnection(connection);
          const sessions = await createRepository(resolved).sessionsWaitingOnPerson(signal);
          return sessions.filter((session) => !session.parent_session_id).length;
        },
        staleTime: 30_000,
        refetchInterval: 60_000,
        retry: false,
      };
    }),
  });
  const counts: Record<string, number> = {};
  others.forEach((connection, index) => {
    const count = results[index]?.data;
    if (count) counts[machineIdentityKey({ connection, source: connection.source })] = count;
  });
  return counts;
}
