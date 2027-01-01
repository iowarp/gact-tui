import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import {
  externalAgentKey,
  externalAgentQueryKeys,
  externalAgentRequest,
  type ExternalAgentEntry,
} from '@/lib/external-agents';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { decodeLivePeerCard, type PeerCard } from '@/lib/peer-card';
import { peerFailure } from '@/lib/peers';
import { useConnectionSettings } from '@/providers/connection-provider';

const PATH = '/v1/external-agents';

/**
 * Add, change and remove a peer. The answer's row shows at once; the list, the Code
 * page and the plugin lists are then read again, as they are when the service's own
 * `plugins.updated` arrives.
 */
export function usePeerActions() {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();

  const refresh = (origin: ConnectionActionOrigin, connection: typeof settings) =>
    void invalidatePluginDependents(queryClient, connection, [], {
      includeEndpointReads: canInvalidateEndpointCache(origin),
    });
  /** Put `row` in the list in place of the installed or own peer `name`; a script's stay. */
  const adopt = (origin: ConnectionActionOrigin, name: string, row?: ExternalAgentEntry | null) => {
    const matches = (item: ExternalAgentEntry) => externalAgentKey(item) === name && item.source !== 'script';
    queryClient.setQueryData<ExternalAgentEntry[]>(
      externalAgentQueryKeys.list(origin.scope),
      (rows) => {
        if (!rows) return rows;
        if (!row) return rows.filter((item) => !matches(item));
        return rows.some(matches)
          ? rows.map((item) => (matches(item) ? row : item))
          : [...rows, row];
      },
    );
  };
  const onMutate = () => ({ origin: captureOrigin(), connection: settings });
  type Started = ReturnType<typeof onMutate>;
  const onError = (error: unknown, _input: unknown, started?: Started) => {
    if (started && peerFailure(error).gone) refresh(started.origin, started.connection);
  };

  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      externalAgentRequest<{ agent: ExternalAgentEntry | null }>(
        settings.endpoint,
        settings.token,
        PATH,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onMutate,
    onSuccess: ({ agent }, _body, { origin, connection }) => {
      if (agent) adopt(origin, externalAgentKey(agent), agent);
      refresh(origin, connection);
    },
    onError,
  });
  const change = useMutation({
    mutationFn: ({ name, changes }: { name: string; changes: Record<string, unknown> }) =>
      externalAgentRequest<{ agent: ExternalAgentEntry | null }>(
        settings.endpoint,
        settings.token,
        `${PATH}/${encodeURIComponent(name)}`,
        { method: 'PATCH', body: JSON.stringify(changes) },
      ),
    onMutate,
    onSuccess: ({ agent }, { name }, { origin, connection }) => {
      if (agent) adopt(origin, name, agent);
      refresh(origin, connection);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (name: string) =>
      externalAgentRequest<{ id: string; removed: boolean }>(
        settings.endpoint,
        settings.token,
        `${PATH}/${encodeURIComponent(name)}`,
        { method: 'DELETE' },
      ),
    onMutate,
    onSuccess: (_answer, name, { origin, connection }) => {
      adopt(origin, name);
      refresh(origin, connection);
    },
    onError,
  });
  return { add, change, remove };
}

/** Read an agent's card: `body` is an address and an optional token, or what a peer is called. */
export function usePeerCardCheck() {
  const { settings } = useConnectionSettings();
  return useMutation({
    mutationFn: async (body: Record<string, unknown>): Promise<PeerCard> =>
      decodeLivePeerCard(
        await externalAgentRequest<unknown>(settings.endpoint, settings.token, `${PATH}/card`, {
          method: 'POST',
          body: JSON.stringify(body),
        }),
      ),
  });
}
