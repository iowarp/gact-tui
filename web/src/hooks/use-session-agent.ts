import {
  agentPluginsSupported,
  emptyAgentDelta,
  TransportError,
  type AgentDelta,
  type CapabilityNegotiation,
  type PluginChangeApply,
  type SessionAgent,
} from '@clio/core/v3';
import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnectorCheckRefetch } from '@/hooks/use-connectors';
import { useRepository } from '@/hooks/use-repository';
import { anyConnectorStarting } from '@/lib/connector-presentation';
import { queryKeys } from '@/lib/query-keys';
import { connectionScope } from '@/lib/connection-scope';
import { CAPABILITIES_RETRY_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * Whether the connected service composes agents from plugins; `undefined`
 * until its capabilities are known. Every plugin and agent route depends on it.
 */
export function useAgentPluginsSupported(): boolean | undefined {
  const capabilities = useAgentCapabilities();
  if (!capabilities.data) return notOffered(capabilities.error) ? false : undefined;
  return agentPluginsSupported(capabilities.data);
}

/** Only a service with no capabilities route lacks them; any other failure is not an answer. */
function notOffered(error: Error | null) {
  return error instanceof TransportError && error.status === 404;
}

/**
 * Only the capability flags, so a refetch that changes nothing else (the model catalog's
 * observation time moves on every read) keeps the same data and re-renders no reader.
 */
function capabilityFlags(negotiation: CapabilityNegotiation) {
  return negotiation.capabilities;
}

function useAgentCapabilities() {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.capabilities(settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.capabilities(signal),
    enabled: credentialsReady && hasActiveConnection,
    select: capabilityFlags,
    // A restarting service stays unknown, not unsupported, until it answers again.
    refetchInterval: (query) =>
      query.state.status === 'error' && !notOffered(query.state.error)
        ? CAPABILITIES_RETRY_MS
        : false,
  });
}

/** New connection-only and sign-in semantics must be acknowledged by the agent host. */
export function useExtensionsSupported(): boolean | undefined {
  const capabilities = useAgentCapabilities();
  if (!capabilities.data) return notOffered(capabilities.error) ? false : undefined;
  return capabilities.data.x_clio_extension_library === true;
}

/** Whether the connected service keeps a prompt registry; `undefined` until known. */
export function usePromptRegistrySupported(): boolean | undefined {
  const capabilities = useAgentCapabilities();
  if (!capabilities.data) return notOffered(capabilities.error) ? false : undefined;
  return capabilities.data.x_clio_prompt_registry === true;
}

/**
 * The session's pinned agent resolution, and the one way to change it: send
 * the session's whole delta. The server reruns resolution and pins the result,
 * so the view always shows what the next turn runs. `compact` compacts the
 * conversation, which joins a change held as a note to the prompt.
 */
export function useSessionAgent(sessionId: string | undefined) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  const key = queryKeys.key('session-agent', settings.endpoint, sessionId ?? '');
  const agent = useQuery({
    queryKey: key,
    enabled: Boolean(sessionId) && supported === true,
    queryFn: ({ signal }) => repository.sessionAgent(sessionId!, signal),
  });
  const update = useMutation({
    mutationFn: (input: { delta?: AgentDelta; ref?: string; apply?: PluginChangeApply }) =>
      repository.updateSessionAgent(sessionId!, input),
    onSuccess: async (next: SessionAgent) => {
      queryClient.setQueryData(key, next);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.key('sessions', settings.endpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('session-toolset', settings.endpoint),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('summon-targets', settings.endpoint, sessionId ?? ''),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('mentions', settings.endpoint, sessionId ?? ''),
        }),
      ]);
    },
  });
  // A compaction settles a change held as a note: the prompt catches up with
  // the pinned resolution, so the agent's prompt basis is read again.
  const compact = useMutation({
    mutationFn: () => repository.compactSession(sessionId!),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return { supported, agent, update, compact };
}

/** Installed plugins and packs, shared by the + menu and Settings. */
export function usePluginCatalog(enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  const refetch = useConnectorCheckRefetch();
  return useQuery({
    queryKey: queryKeys.key('plugins', settings.endpoint, connectionScope(settings)),
    enabled: enabled && supported === true,
    queryFn: ({ signal }) => repository.plugins(signal),
    // A connector a plugin follows may still be starting (CN3).
    refetchInterval: (query) =>
      refetch(
        anyConnectorStarting((query.state.data?.plugins ?? []).map((plugin) => plugin.connector)),
      ),
  });
}

/** Source identities and revisions, without fetching content or connecting servers. */
export function usePluginMarketplaces(enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  return useQuery({
    queryKey: queryKeys.key('plugin-marketplaces', settings.endpoint, connectionScope(settings)),
    enabled: enabled && supported === true,
    queryFn: ({ signal }) => repository.pluginMarketplaces(signal),
  });
}

/** Async background check for newer commits on followed marketplace branches. */
export function usePluginMarketplaceUpdates(enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  return useQuery({
    queryKey: queryKeys.key(
      'plugin-marketplace-updates',
      settings.endpoint,
      connectionScope(settings),
    ),
    enabled: enabled && supported === true,
    queryFn: ({ signal }) => repository.checkPluginMarketplaceUpdates(undefined, signal),
    staleTime: 30_000,
    retry: false,
  });
}

/** Installed agents and the person's saved agents. */
export function useInstalledAgents(enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  return useQuery({
    queryKey: queryKeys.key('agents', settings.endpoint, connectionScope(settings)),
    enabled: enabled && supported === true,
    queryFn: ({ signal }) => repository.agents(signal),
  });
}

/**
 * Plugins required by the default agent's operational layers
 * (`core`, `agent`, `pack`, `required` — never `user` or `connector`), as
 * `marketplace/id` references. Two sources may ship the same id, so a bare id
 * stands in only when the resolution names no source.
 * Used by Extensions and Tools to separate CLIO's operational plugins
 * from optional domain plugins without a hardcoded name list.
 */
export function useOperationalPluginIds(enabled = true): ReadonlySet<string> {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  const defaults = useQuery({
    queryKey: queryKeys.sessionDefaults(settings.endpoint, connectionScope(settings)),
    enabled: enabled && supported === true,
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
  });
  const defaultRef = defaults.data?.default_agent_ref || defaults.data?.agent_ref || '';
  const resolution = useQuery({
    queryKey: queryKeys.key(
      'agent-resolution',
      settings.endpoint,
      connectionScope(settings),
      defaultRef,
    ),
    enabled: enabled && supported === true && Boolean(defaultRef),
    queryFn: ({ signal }) => repository.resolveAgent(defaultRef, emptyAgentDelta, signal),
  });
  return useMemo(() => {
    const ids = new Set<string>();
    for (const plugin of resolution.data?.plugins ?? []) {
      if (plugin.provenance.source !== 'user' && plugin.provenance.source !== 'connector') {
        ids.add(plugin.marketplace ? `${plugin.marketplace}/${plugin.id}` : plugin.id);
      }
    }
    return ids;
  }, [resolution.data?.plugins]);
}

/** Whether an installed plugin is part of CLIO's own operational set. */
export function isOperationalPlugin(
  plugin: { id: string; marketplace?: string },
  operationalIds: ReadonlySet<string>,
): boolean {
  if (plugin.marketplace === 'clio-builtin') return true;
  return (
    operationalIds.has(`${plugin.marketplace ?? ''}/${plugin.id}`) || operationalIds.has(plugin.id)
  );
}
