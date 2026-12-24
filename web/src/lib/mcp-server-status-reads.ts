import type { QueryClient } from '@tanstack/react-query';
import { queryKeys, type ClioQueryNamespace } from '@/lib/query-keys';

/**
 * Reads, keyed by endpoint, that show an MCP server's status: the server lists, one
 * server's detail and inventory, the tools it contributes and the connectors that
 * start it.
 */
export const MCP_SERVER_STATUS_READS = [
  'mcp-servers',
  'mcp-server',
  'mcp-server-inventory',
  'tools',
  'connectors',
] as const satisfies readonly ClioQueryNamespace[];

/**
 * Service-wide events that change an MCP server's status. They carry no session and
 * are replayed after a reconnect, so they are a reason to read the status again,
 * never the status to show.
 */
const MCP_SERVER_STATUS_EVENTS: ReadonlySet<string> = new Set([
  'mcp.server.error',
  'mcp.server.reconnected',
]);

export function changesMcpServerStatus(eventName: string | undefined): boolean {
  return eventName !== undefined && MCP_SERVER_STATUS_EVENTS.has(eventName);
}

/** Read every MCP server status for this connection again; one failed read does not fail it. */
export async function invalidateMcpServerStatus(
  queryClient: QueryClient,
  endpoint: string,
): Promise<void> {
  await Promise.allSettled(
    MCP_SERVER_STATUS_READS.map((namespace) =>
      queryClient.invalidateQueries({ queryKey: queryKeys.key(namespace, endpoint) }),
    ),
  );
}
