import type { McpServerDefinition } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { useRepository } from '@/hooks/use-repository';
import { useRemoveSavedMcp, useSavedMcpServices } from '@/hooks/use-saved-mcp-services';
import {
  isNonOsSecretStore,
  postureToCredentialLocation,
} from '@/lib/credential-location';
import { anyServerPreparing } from '@/lib/mcp-preparation';
import { mcpServiceEntries } from '@/lib/mcp-service-entries';
import { serviceEntryTitle, serviceKind } from '@/lib/mcp-service-presentation';
import { queryKeys } from '@/lib/query-keys';
import { MCP_PREPARING_POLL_MS } from '@/lib/runtime-limits';
import { newItemKey } from '@/lib/settings-row-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { CredentialLocationRow } from './credential-location-row';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { ExtensionAddDialog } from './extension-add-dialog';
import { McpConnectionDetails } from './mcp-connection-details';
import { McpSignInDialog } from './mcp-sign-in';
import { DetailPane, ListDetailLayout } from './primitives/detail-pane';
import { StateView } from './primitives/state-view';
import { McpServiceIcon, McpServiceList } from './settings-mcp-services';
import { SettingsGroupLabel } from './settings-row';
import { PracticeLayerContext } from '@/lib/school/practice/practice-layer-context';
import { tourAnchor } from '@/lib/school/anchors';
import { t } from '@lingui/core/macro';

const GROUP = t`Remote MCP servers`;

/**
 * The Remote tools segment of Tools and MCP servers: the MCP servers reached by
 * URL, whose tools run on another machine. Relay placements from earlier
 * versions are not converted; each remote server is added again by its URL.
 */
export function RelaySettings() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const inPractice = useContext(PracticeLayerContext);
  const { settings } = useConnectionSettings();
  const saved = useSavedMcpServices();
  const authPosture = useAuthPosture();
  const [adding, setAdding] = useState(false);
  const [signingIn, setSigningIn] = useState('');
  const [detailKey, setDetailKey] = useState('');

  const servers = useQuery({
    queryKey: queryKeys.key('mcp-servers', settings.endpoint, 'global', undefined),
    queryFn: ({ signal }) => repository.mcpServers(undefined, signal),
    refetchInterval: (query) =>
      anyServerPreparing(query.state.data) ? MCP_PREPARING_POLL_MS : false,
  });
  const entries = useMemo(
    () =>
      mcpServiceEntries(servers.data ?? [], saved.data ?? [], []).filter(
        (entry) => serviceKind(entry) === 'remote',
      ),
    [servers.data, saved.data],
  );
  const detailEntry = entries.find((entry) => entry.key === detailKey);
  const relayCredentialLocation = authPosture.data
    ? postureToCredentialLocation(authPosture.data)
    : undefined;

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.key('mcp-servers', settings.endpoint) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.key('tools', settings.endpoint) }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('mcp-configurations', settings.endpoint),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.key('relay-status', settings.endpoint) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.key('auth-posture', settings.endpoint) }),
    ]);
  const reconnect = useMutation({
    mutationFn: (server: McpServerDefinition) => repository.reconnectMcpServer(server.id),
    onSuccess: async () => {
      await invalidate();
      toast.success(t`Remote server reconnected`);
    },
    onError: (error) => toast.error(error.message),
  });
  const disconnect = useMutation({
    mutationFn: (server: McpServerDefinition) => repository.deleteMcpServer(server.id),
    onSuccess: async () => {
      await invalidate();
      toast.success(t`Remote server disconnected`);
    },
    onError: (error) => toast.error(error.message),
  });
  const removeSaved = useRemoveSavedMcp();

  let list;
  if (servers.isPending || saved.isPending)
    list = <StateView kind="loading" size="row" title={t`Loading remote MCP servers…`} />;
  else if (servers.error)
    list = (
      <div data-hint={servers.error.message}>
        <StateView
          action={{ label: t`Retry`, onClick: () => void servers.refetch() }}
          kind="error"
          size="row"
          title={t`Remote MCP servers couldn’t be listed.`}
        />
      </div>
    );
  // The group label's + adds by URL, as in every other Settings list.
  else if (!entries.length)
    list = <StateView kind="empty" size="row" title={t`No remote MCP servers yet.`} />;
  else
    list = (
      <McpServiceList
        entries={entries}
        label={GROUP}
        onDetails={(entry) => setDetailKey((current) => (current === entry.key ? '' : entry.key))}
        onDisconnect={(server) => disconnect.mutateAsync(server)}
        onReconnect={(server) => reconnect.mutate(server)}
        onRemoveSaved={(service) => removeSaved.mutateAsync(service)}
        reconnecting={reconnect.isPending ? reconnect.variables?.id : undefined}
        selectedKey={detailEntry?.key}
      />
    );

  return (
    <section
      aria-label={GROUP}
      className="grid min-w-0 grid-cols-1"
      onKeyDown={newItemKey(() => setAdding(true))}
      {...tourAnchor('remote-tools')}
    >
      <SettingsGroupLabel
        addLabel={t`Add a remote MCP server by URL`}
        className="mt-0 mb-1"
        onAdd={() => setAdding(true)}
      >
        {GROUP}
      </SettingsGroupLabel>
      <SecretStorePostureNotice className="mb-2" posture={authPosture.data} />
      {relayCredentialLocation && !isNonOsSecretStore(authPosture.data) ? (
        <div className="mb-2 border-b border-border/60 pb-2">
          <CredentialLocationRow
            label={t`Credential storage`}
            location={relayCredentialLocation}
          />
        </div>
      ) : null}
      <ListDetailLayout
        detail={
          detailEntry && (detailEntry.server || detailEntry.saved) ? (
            <DetailPane
              icon={<McpServiceIcon entry={detailEntry} />}
              key={detailEntry.key}
              onClose={() => setDetailKey('')}
              title={serviceEntryTitle(detailEntry)}
            >
              <McpConnectionDetails
                credentialLocation={
                  detailEntry.saved?.credential_location ?? detailEntry.server?.credential_location
                }
                server={(detailEntry.server ?? detailEntry.saved)!}
              />
            </DetailPane>
          ) : undefined
        }
        list={list}
      />
      {/* Notes are the first thing a narrow window drops. */}
      {inPractice ? null : (
        <p className="mt-3 text-xs text-muted-foreground max-sm:hidden">
          {t`Relay placements from earlier versions are not converted. Add each remote server again by its URL.`}
        </p>
      )}

      {signingIn ? (
        <McpSignInDialog
          name={signingIn}
          onClose={() => setSigningIn('')}
          onConnected={() => void invalidate()}
        />
      ) : null}
      {adding ? (
        <ExtensionAddDialog
          choice={{ kind: 'remote' }}
          connections={saved.data ?? []}
          onClose={() => setAdding(false)}
          onSaved={invalidate}
          onSignIn={setSigningIn}
        />
      ) : null}
    </section>
  );
}
