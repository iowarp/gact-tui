import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useKnownConnections, type KnownConnection } from '@/hooks/use-known-connections';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { useSwitchConnection } from '@/hooks/use-switch-connection';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { inTauri } from '@/lib/transport/tauri-runtime';
import type { CommandMenuScope } from '@/lib/command-menu-scopes';
import {
  globalSearchCommands,
  matchesGlobalSearch,
  type GlobalSearchCommand,
} from '@/lib/global-search-commands';

/** Agents and hosts shown per search. Unit: rows per group. */
const GLOBAL_SEARCH_GROUP_LIMIT = 20;

/**
 * The app-wide part of the palette: actions, navigation, settings, connections,
 * agents and hosts that match `query`. Call it only while the palette is open;
 * it reads saved connections and probes them.
 */
/** A service without this search answers 404; that is no results, not a failure. */
export function isMissingEndpoint(error: unknown): boolean {
  return (error as { status?: number } | null | undefined)?.status === 404;
}

/** Retry a failed search twice, but not one the service does not offer. */
export function retryUnlessMissing(failures: number, error: Error): boolean {
  return !isMissingEndpoint(error) && failures < 2;
}

export function useGlobalSearchMatches(
  query: string,
  scope: CommandMenuScope,
  onFinish: () => void,
) {
  const repository = useRepository();
  const { settings, credentialsReady = true } = useConnectionSettings();
  const brandName = useSettingsBrandName();
  const connections = useKnownConnections();
  const switchConnection = useSwitchConnection();
  const switching = useMutation({
    mutationFn: (connection: KnownConnection) => switchConnection(connection),
    onSuccess: (result) => {
      if (result.status === 'applied') onFinish();
    },
  });
  const searching = Boolean(query.trim());
  const agents = useQuery({
    enabled: credentialsReady && searching,
    queryKey: queryKeys.key('agents', settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.agents(signal),
    retry: retryUnlessMissing,
  });
  const targets = useQuery({
    enabled: credentialsReady && searching,
    queryKey: ['infrastructure-targets', settings.endpoint, connectionScope(settings)],
    queryFn: ({ signal }) => repository.infrastructureTargets(signal),
    retry: retryUnlessMissing,
  });
  const commands = useMemo(() => {
    const browsing: readonly GlobalSearchCommand['group'][] =
      scope === 'settings'
        ? ['Settings']
        : scope === 'more'
          ? ['Infrastructure']
          : scope === 'actions'
            ? ['Navigation', 'Actions']
            : ['Navigation'];
    const matched = globalSearchCommands(inTauri(), brandName).filter((item) =>
      searching
        ? matchesGlobalSearch(query, item.label, item.group, item.keywords)
        : !item.setting && browsing.includes(item.group),
    );
    // As in the filtered Settings window, a section is listed by name only when
    // none of its rows match, so both count the same settings.
    const withRows = new Set(
      matched.flatMap((item) => (item.setting ? [item.id.split(':')[1]] : [])),
    );
    return {
      Actions: matched.filter((item) => item.group === 'Actions'),
      Navigation: matched.filter((item) => item.group === 'Navigation'),
      Settings: matched.filter(
        (item) =>
          item.group === 'Settings' &&
          !(item.id.startsWith('settings:') && withRows.has(item.id.slice('settings:'.length))),
      ),
      Infrastructure: matched.filter((item) => item.group === 'Infrastructure'),
    };
  }, [brandName, query, scope, searching]);
  const matchedConnections = useMemo(
    () =>
      // Browsing, saved connections belong to More only: All starts on places.
      !searching && scope !== 'more'
        ? []
        : connections.filter((item) =>
            matchesGlobalSearch(
              query,
              'connections services',
              item.label,
              item.location,
              item.endpoint,
            ),
          ),
    [connections, query, scope, searching],
  );
  const matchedAgents = useMemo(
    () =>
      searching
        ? (agents.data ?? [])
            .filter((item) =>
              matchesGlobalSearch(
                query,
                'agents',
                item.ref,
                item.name,
                item.description,
                item.role,
              ),
            )
            .slice(0, GLOBAL_SEARCH_GROUP_LIMIT)
        : [],
    [agents.data, query, searching],
  );
  const matchedTargets = useMemo(
    () =>
      searching
        ? (targets.data ?? [])
            .filter((item) =>
              matchesGlobalSearch(
                query,
                'infrastructure hosts computers servers',
                item.id,
                item.label,
              ),
            )
            .slice(0, GLOBAL_SEARCH_GROUP_LIMIT)
        : [],
    [query, searching, targets.data],
  );
  return {
    commands,
    connections: matchedConnections,
    agents: matchedAgents,
    targets: matchedTargets,
    // A backend without the endpoint (404) has nothing to search: not an error.
    agentsError: searching && !isMissingEndpoint(agents.error) ? agents.error : null,
    targetsError: searching && !isMissingEndpoint(targets.error) ? targets.error : null,
    switching,
    counts: {
      actions: commands.Actions.length + commands.Navigation.length,
      // Agents sit under More: the filtered Settings window lists settings rows only.
      settings: commands.Settings.length,
      more:
        commands.Infrastructure.length +
        matchedAgents.length +
        matchedConnections.length +
        matchedTargets.length,
    },
  };
}

export type GlobalSearchMatches = ReturnType<typeof useGlobalSearchMatches>;
