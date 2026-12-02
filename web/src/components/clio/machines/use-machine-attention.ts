import { useQueries } from '@tanstack/react-query';
import type { KnownConnection } from '@/hooks/use-known-connections';
import { createRepository } from '@/lib/connection';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * How many conversations on each other connected machine are waiting on the
 * person. The current machine is left out: its own attention shows in the bell.
 */
export function useMachineAttention(
  connections: readonly KnownConnection[],
  currentEndpoint: string,
): Record<string, number> {
  const { resolveConnection } = useConnectionSettings();
  const others = connections.filter(
    (connection) =>
      connection.endpoint !== currentEndpoint && connection.availability?.state === 'healthy',
  );
  const results = useQueries({
    queries: others.map((connection) => ({
      queryKey: queryKeys.key('machine-attention', connection.endpoint),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const resolved = await resolveConnection(connection);
        const sessions = await createRepository(resolved).sessionsWaitingOnPerson(signal);
        return sessions.filter((session) => !session.parent_session_id).length;
      },
      staleTime: 30_000,
      refetchInterval: 60_000,
      retry: false,
    })),
  });
  const counts: Record<string, number> = {};
  others.forEach((connection, index) => {
    const count = results[index]?.data;
    if (count) counts[connection.endpoint] = count;
  });
  return counts;
}
