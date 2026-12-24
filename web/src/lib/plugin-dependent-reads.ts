import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys, type ClioQueryNamespace } from '@/lib/query-keys';

/**
 * Reads, keyed by endpoint, that a marketplace or plugin change makes stale: the
 * sources and their revisions (About reads the installed commit from capabilities),
 * the catalog, agents and their resolutions, a plugin's inspection, offers, tools,
 * hooks and the MCP servers plugins declare.
 */
export const PLUGIN_DEPENDENT_READS = [
  'capabilities',
  'plugin-marketplaces',
  'plugin-marketplace-updates',
  'plugins',
  'plugin-inspection',
  'agents',
  'agent-resolution',
  'agent-draft',
  'session-agent',
  'offer-list',
  'tools',
  'hook-inspection',
  'mcp-configurations',
  'mcp-servers',
] as const satisfies readonly ClioQueryNamespace[];

/** Reads keyed by the connection scope alone (it already carries the endpoint). */
const SCOPED_PLUGIN_READS = ['plugin-pages', 'plugin-tabs', 'tool-settings'] as const;

/** Every read a plugin or marketplace change makes stale, for this one connection. */
export function pluginDependentKeys(settings: { endpoint: string; token?: string }): QueryKey[] {
  const scope = connectionScope(settings);
  return [
    ...PLUGIN_DEPENDENT_READS.map((namespace) => queryKeys.key(namespace, settings.endpoint)),
    ...SCOPED_PLUGIN_READS.map((namespace) => [namespace, scope]),
  ];
}

/** Refresh what a plugin or marketplace change made stale; one unavailable read does not fail it. */
export async function invalidatePluginDependents(
  queryClient: QueryClient,
  settings: { endpoint: string; token?: string },
  extra: readonly QueryKey[] = [],
): Promise<void> {
  const keys = [...pluginDependentKeys(settings), ...extra];
  // Invalidation reuses a first read that is still in flight instead of restarting it, so
  // a read sent before the change would settle as the current answer. Drop it to read again.
  await Promise.allSettled(
    keys.map((queryKey) =>
      queryClient.cancelQueries({
        queryKey,
        predicate: (query) =>
          query.state.data === undefined && query.state.fetchStatus === 'fetching',
      }),
    ),
  );
  await Promise.allSettled(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
