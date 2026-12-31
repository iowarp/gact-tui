import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys, type ClioQueryNamespace } from '@/lib/query-keys';

/**
 * Reads keyed by `[namespace, endpoint, connectionScope(settings)]` that a
 * marketplace or plugin change makes stale for this connection identity.
 */
const ENDPOINT_SCOPED_PLUGIN_READS = [
  'capabilities',
  'plugin-marketplaces',
  'plugin-marketplace-updates',
  'plugins',
  'plugin-inspection',
  'agents',
  'agent-resolution',
  'offer-list',
  'mcp-configurations',
] as const satisfies readonly ClioQueryNamespace[];

/**
 * Reads keyed by `[namespace, endpoint]` without an identity scope segment that
 * a marketplace or plugin change makes stale.
 */
const ENDPOINT_ONLY_PLUGIN_READS = [
  'agent-draft',
  'session-agent',
  'summon-targets',
  'mentions',
  'mention-rows',
  'tools',
  'hook-inspection',
  'mcp-servers',
] as const satisfies readonly ClioQueryNamespace[];

/**
 * Reads, keyed by endpoint (and connection scope where supported), that a
 * marketplace or plugin change makes stale: the sources and their revisions
 * (About reads the installed commit from capabilities), the catalog, agents and
 * their resolutions, what `@` can name, a plugin's inspection, offers, tools, hooks and the MCP
 * servers plugins declare.
 */
export const PLUGIN_DEPENDENT_READS = [
  ...ENDPOINT_ONLY_PLUGIN_READS,
  ...ENDPOINT_SCOPED_PLUGIN_READS,
] as const satisfies readonly ClioQueryNamespace[];

/** Reads keyed by the connection scope alone (it already carries the endpoint). */
const SCOPED_PLUGIN_READS = [
  'plugin-pages',
  'plugin-tabs',
  'plugin-viewers',
  'tool-settings',
  'external-agents',
] as const;

export interface InvalidatePluginDependentsOptions {
  /**
   * Whether endpoint-only query keys (those without a connectionScope segment)
   * may be cancelled/invalidated. Set false when another identity is active on
   * the same endpoint so a late settlement cannot disturb its live reads.
   */
  includeEndpointReads?: boolean;
}

/** Every read a plugin or marketplace change makes stale, for this one connection. */
export function pluginDependentKeys(
  settings: { endpoint: string; token?: string },
  options?: InvalidatePluginDependentsOptions,
): QueryKey[] {
  const scope = connectionScope(settings);
  const includeEndpointReads = options?.includeEndpointReads ?? true;
  return [
    ...(includeEndpointReads
      ? ENDPOINT_ONLY_PLUGIN_READS.map((namespace) => queryKeys.key(namespace, settings.endpoint))
      : []),
    ...ENDPOINT_SCOPED_PLUGIN_READS.map((namespace) =>
      queryKeys.key(namespace, settings.endpoint, scope),
    ),
    ...SCOPED_PLUGIN_READS.map((namespace) => [namespace, scope]),
  ];
}

/** Refresh what a plugin or marketplace change made stale; one unavailable read does not fail it. */
export async function invalidatePluginDependents(
  queryClient: QueryClient,
  settings: { endpoint: string; token?: string },
  extra: readonly QueryKey[] = [],
  options?: InvalidatePluginDependentsOptions,
): Promise<void> {
  const keys = [...pluginDependentKeys(settings, options), ...extra];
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
