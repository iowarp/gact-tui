import type {
  MarketplaceUpdateStatus,
  PluginEntry,
  PluginPage,
  SavedMcpService,
} from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BoxIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  GlobeIcon,
  KeyRoundIcon,
  PlugIcon,
  SparklesIcon,
} from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import {
  useConnectorActions,
  useConnectorChanges,
  useConnectors,
  useInvalidateConnectors,
} from '@/hooks/use-connectors';
import { useNow } from '@/hooks/use-now';
import { useRepository } from '@/hooks/use-repository';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { useWindowContentHeight } from '@/hooks/use-window-content-height';
import { useRemoveSavedMcp, useSavedMcpServices } from '@/hooks/use-saved-mcp-services';
import {
  isOperationalPlugin,
  useExtensionsSupported,
  useInstalledAgents,
  useOperationalPluginIds,
  usePluginCatalog,
  usePluginMarketplaces,
  usePluginMarketplaceUpdates,
} from '@/hooks/use-session-agent';
import { invalidatePluginPages, usePluginPagesQuery } from '@/lib/a2ui/plugin-pages';
import { connectionScope } from '@/lib/connection-scope';
import { bundlingPlugin } from '@/lib/connector-plugin';
import { anyConnectorStarting } from '@/lib/connector-presentation';
import {
  copyAddress,
  copyReference,
  defaultAdd,
  extensionEntries,
  isShippedPlugin,
  LOCAL_MARKETPLACE,
  LOCAL_PLACEHOLDER,
  type ExtensionEntry,
  type ExtensionType,
} from '@/lib/extension-library-entries';
import { DeleteIcon, RefreshIcon } from '@/lib/icon-vocabulary';
import { serviceTarget } from '@/lib/mcp-service-presentation';
import { queryKeys } from '@/lib/query-keys';
import { newItemKey } from '@/lib/settings-row-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ConnectorLogo } from './connector-need-rows';
import { ConnectorPane } from './connector-pane';
import { ExtensionAddDialog, type ExtensionAdd } from './extension-add-dialog';
import { ExtensionScopeHeading } from './extension-scope-heading';
import { useDiscoverItems, type DiscoverItem } from './extension-discover';
import { DiscoverCatalog, type CatalogEntry } from './discover-catalog';
import { listedInYours } from '@/lib/connector-groups';
import { BackupDialog, DiscoverPane, McpConnectionPane } from './extension-library-panes';
import { McpRegistrySection } from './extension-registry-section';
import { ExtensionToolbar, type ExtensionView } from './extension-library-toolbar';
import { ExtensionRow, SlotButton } from './extension-parts';
import { PluginIcon } from './installed-plugin-list';
import { marketplaceSlot, useMarketplaceManager } from './marketplace-manager';
import { MarketplaceActions } from './marketplace-actions';
import { McpSignInDialog } from './mcp-sign-in';
import { PluginDetailPane } from './plugin-explorer';
import { OfferListRow } from './offer-list-row';
import { ListDetailLayout } from './primitives/detail-pane';
import { IconButton } from './primitives/icon-button';
import { ItemList } from './primitives/item-row';
import { StateView } from './primitives/state-view';
import { PrivateLocalLibrary } from './private-local-library';
import { SettingsGroupLabel } from './settings-row';
import { MarketplaceDetailPane } from './settings-plugins';
import { RowConfirm } from './primitives/row-confirm';
import { RemoveSavedMcpDialog } from './settings-saved-mcp';
import { useExtensionLibraryActions } from './use-extension-library-actions';
import { ph, plural, t } from '@lingui/core/macro';

/** Each type's empty state, written whole (not composed from the type's label). */
const EMPTY_TITLES: Record<ExtensionType, string> = {
  plugins: t`No plugins yet.`,
  marketplaces: t`No marketplaces yet.`,
  mcp: t`No MCP connections yet.`,
  skills: t`No skills yet.`,
};

type Detail =
  | { kind: 'connector'; id: string }
  | { kind: 'plugin'; ref: string; pending: boolean; skill?: string }
  | { kind: 'marketplace'; name: string }
  | { kind: 'mcp'; name: string }
  | { kind: 'discover'; key: string };

/** Connectors, plugins, marketplaces and skills: one list, one pane beside it. */
export function ExtensionLibrary(props: {
  initialWorkspaceId?: string;
  initialSessionId?: string;
}) {
  const { settings } = useConnectionSettings();
  return <ExtensionLibraryContents key={connectionScope(settings)} {...props} />;
}

function ExtensionLibraryContents({
  initialWorkspaceId,
}: {
  initialWorkspaceId?: string;
  initialSessionId?: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const catalog = usePluginCatalog();
  const marketplaces = usePluginMarketplaces();
  const pluginPages = usePluginPagesQuery();
  const supported = useExtensionsSupported();
  const agents = useInstalledAgents();
  const saved = useSavedMcpServices();
  const connectorList = useConnectors(supported !== false);
  const connectorActions = useConnectorActions();
  const invalidateConnectors = useInvalidateConnectors();
  const manager = useMarketplaceManager();
  const { exporting, exportMarketplace, invalidate, reconnect } = useExtensionLibraryActions();
  const servers = useQuery({
    queryKey: queryKeys.key('mcp-servers', settings.endpoint, initialWorkspaceId || 'global'),
    queryFn: ({ signal }) => repository.mcpServers(initialWorkspaceId || undefined, signal),
  });
  const [type, setType] = useState<ExtensionType>('plugins');
  const [view, setView] = useState<ExtensionView>('yours');
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [registrySearch, setRegistrySearch] = useState('');
  const [cursor, setCursor] = useState('');
  const [detail, setDetail] = useState<Detail>();
  const [adding, setAdding] = useState<ExtensionAdd>();
  const [signing, setSigning] = useState<string>();
  const [removing, setRemoving] = useState<SavedMcpService>();
  // A row's Remove asks inline on that row; the detail pane's Remove keeps its dialog.
  const [askingRemove, setAskingRemove] = useState('');
  const removeSaved = useRemoveSavedMcp((service) =>
    setDetail((shown) =>
      shown?.kind === 'mcp' && shown.name === service.name ? undefined : shown,
    ),
  );
  const [backup, setBackup] = useState(false);
  const [localDetails, setLocalDetails] = useState(false);
  const [paneRoot, paneHeight] = useWindowContentHeight();

  const plugins = catalog.data?.plugins ?? [];
  const installed = marketplaces.data ?? [];
  const services = saved.data ?? [];
  const connectors = connectorList.data ?? [];
  const location = useLocation();
  const navigate = useNavigate();

  // Open the requested plugin or connection when navigated here from a Tools "Connect" button.
  const catalogPlugins = catalog.data?.plugins;
  const connectorRows = connectorList.data;
  useEffect(() => {
    const state =
      location.state && typeof location.state === 'object'
        ? (location.state as Record<string, unknown>)
        : undefined;
    const selectConnection =
      typeof state?.selectConnection === 'string' ? state.selectConnection.trim() : '';
    const selectPluginRef =
      typeof state?.selectPluginRef === 'string' ? state.selectPluginRef.trim() : '';
    if (!selectConnection && !selectPluginRef) return;
    if (catalog.isPending || connectorList.isPending) return;

    const matchedConnector = (connectorRows ?? []).find(
      (item) =>
        (selectConnection && item.id === selectConnection) ||
        (selectPluginRef && item.plugin_ref === selectPluginRef),
    );
    if (matchedConnector) {
      setType('plugins');
      setView(listedInYours(matchedConnector) ? 'yours' : 'discover');
      setDetail({ kind: 'connector', id: matchedConnector.id });
    } else {
      const matchedPlugin = selectPluginRef
        ? (catalogPlugins ?? []).find((item) => item.ref === selectPluginRef)
        : undefined;
      if (matchedPlugin) {
        setType('plugins');
        setView('yours');
        setDetail({
          kind: 'plugin',
          ref: matchedPlugin.ref,
          pending: matchedPlugin.pending_trust,
        });
      } else if (selectConnection) {
        setType('mcp');
        setView('yours');
        setAdding({ kind: 'remote', title: selectConnection });
      }
    }
    const { selectConnection: _c, selectPluginRef: _p, ...rest } = state ?? {};
    void navigate(location, {
      replace: true,
      state: Object.keys(rest).length ? rest : null,
    });
  }, [
    catalog.isPending,
    catalogPlugins,
    connectorList.isPending,
    connectorRows,
    location,
    navigate,
  ]);
  const connectorChanges = useConnectorChanges();
  // Async background check whenever the Marketplaces tab is open; never blocks rendering.
  const marketplaceUpdatesQuery = usePluginMarketplaceUpdates(
    type === 'marketplaces' && view === 'yours',
  );
  const marketplaceUpdateMap = new Map<string, MarketplaceUpdateStatus>();
  for (const item of marketplaceUpdatesQuery.data?.marketplaces ?? []) {
    marketplaceUpdateMap.set(item.name, item);
  }
  const updatableMarketplaces = (marketplaceUpdatesQuery.data?.marketplaces ?? [])
    .filter((item) => item.status === 'update_available' || item.update_available)
    .map((item) => item.name);
  const incompatibleMarketplace = (marketplaceUpdatesQuery.data?.marketplaces ?? []).find(
    (item) => item.status === 'incompatible',
  );
  const incompatibleRequiredVersion =
    incompatibleMarketplace?.required_clio_version || incompatibleMarketplace?.min_clio_version || '';
  const failedMarketplaceCheck = (marketplaceUpdatesQuery.data?.marketplaces ?? []).find(
    (item) => item.status === 'error' && Boolean(item.message || item.error),
  );
  const failedMarketplaceMessage =
    failedMarketplaceCheck?.message || failedMarketplaceCheck?.error || '';
  // A check in flight counts its time here, between the service's connector.changed events.
  const now = useNow(anyConnectorStarting(connectors.map((row) => row.state)));
  const serverRows = servers.data ?? [];
  const mine = agents.data?.filter((agent) => agent.kind === 'user') ?? [];
  const hasLocalItems = Boolean(
    plugins.some((plugin) => plugin.marketplace === LOCAL_MARKETPLACE) || mine.length,
  );
  const listed = installed.some((row) => row.name === LOCAL_MARKETPLACE)
    ? installed
    : [...installed, LOCAL_PLACEHOLDER];
  const marketplaceFor = (name: string) => listed.find((row) => row.name === name);
  const term = search.trim();
  const entries = extensionEntries({
    type,
    plugins,
    // Your library appears in All once something is saved to it.
    marketplaces:
      type === 'marketplaces' || hasLocalItems
        ? listed
        : listed.filter((row) => row !== LOCAL_PLACEHOLDER),
    saved: services,
    servers: serverRows,
    connectors,
    changes: connectorChanges,
    marketplaceUpdates: marketplaceUpdateMap,
    now,
    term,
  });
  const nothingInstalled =
    !connectors.length &&
    !plugins.length &&
    !installed.length &&
    !services.length &&
    !hasLocalItems;
  const loadError = catalog.error ?? marketplaces.error;
  const loading = supported !== false && (catalog.isPending || marketplaces.isPending);

  const { curated, registry, registryItems } = useDiscoverItems({
    enabled: view === 'discover' && type === 'mcp' && registrySearch === term,
    search: registrySearch,
    cursor,
    onAdd: setAdding,
    onAddMarketplace: manager.openInstall,
  });
  const viewSkill = (plugin: PluginEntry, skill: string) =>
    setDetail({ kind: 'plugin', ref: plugin.ref, pending: plugin.pending_trust, skill });
  const matches = (item: DiscoverItem) =>
    item.types.includes(type) &&
    (!term || `${item.title} ${item.description}`.toLowerCase().includes(term.toLowerCase()));
  const discoverItems = [...curated, ...registryItems];

  const open = (next: Detail) => setDetail(next);
  // The other view's list doesn't hold the open row, so its pane closes with it.
  const changeView = (next: ExtensionView) => {
    setView(next);
    setCursor('');
    setDetail(undefined);
  };
  const close = () => setDetail(undefined);
  const isOpen = (next: Detail) =>
    Boolean(detail) && JSON.stringify(detail) === JSON.stringify(next);
  const changeType = (next: ExtensionType) => {
    setType(next);
    setCursor('');
  };
  const paneClass = 'sticky top-0 self-start h-(--ext-pane-h,min(80dvh,57rem))';

  const pane = (() => {
    if (!detail) return null;
    if (detail.kind === 'connector') {
      const connector = connectors.find((row) => row.id === detail.id);
      return connector ? (
        <ConnectorPane
          className={paneClass}
          connector={connector}
          key={connector.id}
          onClose={close}
          onSignIn={(row) => setSigning(row.id)}
          onViewSkill={viewSkill}
          plugin={bundlingPlugin(connector, plugins)}
        />
      ) : null;
    }
    if (detail.kind === 'plugin') {
      const plugin = plugins.find((row) => row.ref === detail.ref);
      const marketplace = marketplaceFor(plugin?.marketplace ?? detail.ref.split('/')[0]!);
      return (
        <PluginDetailPane
          className={paneClass}
          initialSkill={detail.skill}
          key={`${detail.ref}:${detail.pending}:${detail.skill}`}
          onCheck={marketplace ? () => manager.check(marketplace.name) : undefined}
          onClose={close}
          onTrust={marketplace ? () => manager.requestTrust(marketplace) : undefined}
          onUpdate={marketplace ? () => manager.update(marketplace.name) : undefined}
          pending={detail.pending}
          reference={detail.ref}
          updating={marketplace ? manager.updating(marketplace.name) : false}
        />
      );
    }
    if (detail.kind === 'marketplace') {
      const marketplace = marketplaceFor(detail.name);
      if (!marketplace) return null;
      const local = marketplace.name === LOCAL_MARKETPLACE;
      return (
        <MarketplaceDetailPane
          className={paneClass}
          exportDisabled={!hasLocalItems || exporting}
          key={marketplace.name}
          localCollection={
            local ? (
              <>
                <SettingsGroupLabel>{t`Saved here`}</SettingsGroupLabel>
                <PrivateLocalLibrary
                  detailsOpen={localDetails}
                  onDetailsClose={() => setLocalDetails(false)}
                  onExplore={(plugin) =>
                    open({ kind: 'plugin', ref: plugin.ref, pending: plugin.pending_trust })
                  }
                />
              </>
            ) : undefined
          }
          manager={manager}
          marketplace={marketplace}
          updateStatus={marketplaceUpdateMap.get(marketplace.name)}
          onBackup={() => setBackup(true)}
          onClose={close}
          onExplorePlugin={(plugin) =>
            open({ kind: 'plugin', ref: plugin.ref, pending: plugin.pending_trust })
          }
          onExport={() => void exportMarketplace()}
          onLocalDetails={() => setLocalDetails(true)}
          placeholder={marketplace === LOCAL_PLACEHOLDER}
          plugins={plugins}
        />
      );
    }
    if (detail.kind === 'mcp') {
      const entry = entries.find((row) => row.kind === 'mcp' && row.name === detail.name);
      const row =
        entry?.kind === 'mcp'
          ? entry
          : extensionEntries({
              type: 'mcp',
              plugins: [],
              marketplaces: [],
              saved: services,
              servers: serverRows,
            }).find((item) => item.kind === 'mcp' && item.name === detail.name);
      if (row?.kind !== 'mcp') return null;
      return (
        <McpConnectionPane
          className={paneClass}
          entry={row}
          key={row.name}
          onClose={close}
          onReconnect={row.server ? () => reconnect.mutate(row.server!) : undefined}
          onRemove={row.saved ? () => setRemoving(row.saved) : undefined}
          onSignIn={row.saved && row.remote ? () => setSigning(row.name) : undefined}
          reconnecting={reconnect.isPending}
        />
      );
    }
    const item = discoverItems.find((row) => row.key === detail.key);
    return item ? (
      <DiscoverPane className={paneClass} item={item} key={item.key} onClose={close} />
    ) : null;
  })();

  // Unavailable plugin pages are hidden in the left bar (#80); surface their real cause
  // and a Retry control on the owning plugin's Extensions row instead.
  const unavailablePageByPlugin = new Map<string, PluginPage>();
  for (const page of pluginPages.data ?? []) {
    if (!page.available && !unavailablePageByPlugin.has(page.plugin)) {
      unavailablePageByPlugin.set(page.plugin, page);
    }
  }
  const retryPluginPages = () => {
    invalidatePluginPages(queryClient);
    void pluginPages.refetch();
  };

  const row = (entry: ExtensionEntry) => {
    if (entry.kind === 'connector') {
      const target: Detail = { kind: 'connector', id: entry.connector.id };
      const canEnable = !entry.connector.enabled && entry.connector.state.status !== 'starting';
      return (
        <ExtensionRow
          icon={<ConnectorLogo className="size-5 text-[9px]" connector={entry.connector} />}
          key={entry.key}
          meta={entry.meta}
          description={entry.description}
          needs={entry.needs}
          name={entry.title}
          onExplore={() => open(target)}
          selected={isOpen(target)}
          slot={
            canEnable ? (
              <SlotButton
                disabled={connectorActions.enable.isPending}
                label={t`Enable ${ph({ name: entry.title })}`}
                onClick={() => connectorActions.enable.mutate(entry.connector.id)}
              >
                {t`Enable`}
              </SlotButton>
            ) : undefined
          }
          aligned
          status={entry.status}
        />
      );
    }
    if (entry.kind === 'plugin') {
      const { plugin } = entry;
      const marketplace = marketplaceFor(plugin.marketplace);
      const target: Detail = { kind: 'plugin', ref: plugin.ref, pending: plugin.pending_trust };
      const unavailablePage =
        unavailablePageByPlugin.get(plugin.id) ?? unavailablePageByPlugin.get(plugin.ref);
      return (
        <ExtensionRow
          description={entry.description}
          icon={<PluginIcon kind={plugin.kind} />}
          key={entry.key}
          meta={entry.meta}
          name={entry.title}
          needs={
            unavailablePage
              ? unavailablePage.reason || t`Its page is currently unavailable.`
              : undefined
          }
          onExplore={() => open(target)}
          selected={isOpen(target)}
          aligned
          slot={
            unavailablePage ? (
              <SlotButton
                disabled={pluginPages.isFetching}
                label={t`Retry ${ph({ name: entry.title })}`}
                onClick={retryPluginPages}
              >
                {t`Retry`}
              </SlotButton>
            ) : undefined
          }
          status={
            unavailablePage
              ? { tone: 'error', label: t`Page unavailable` }
              : entry.status
          }
          actions={
            marketplace && marketplace.name !== LOCAL_MARKETPLACE ? (
              <IconButton
                disabled={manager.busy}
                icon={<RefreshIcon />}
                label={t`Update ${ph({ name: marketplace.name })}`}
                onClick={() => manager.update(marketplace.name)}
              />
            ) : null
          }
          menu={
            <>
              {marketplace && (plugin.pending_trust || !plugin.trusted) ? (
                <DropdownMenuItem onSelect={() => manager.requestTrust(marketplace)}>
                  {plugin.pending_trust
                    ? t`Trust update…`
                    : t`Trust ${ph({ name: marketplace.name })}…`}
                </DropdownMenuItem>
              ) : null}
              {marketplace ? (
                <DropdownMenuItem onSelect={() => manager.check(marketplace.name)}>
                  {t`Check plugins`}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => copyReference(plugin.ref)}>
                <CopyIcon aria-hidden="true" />
                {t`Copy reference`}
              </DropdownMenuItem>
            </>
          }
        />
      );
    }
    if (entry.kind === 'skill') {
      const target: Detail = {
        kind: 'plugin',
        ref: entry.plugin.ref,
        pending: entry.plugin.pending_trust,
        skill: entry.skill,
      };
      return (
        <ExtensionRow
          icon={<SparklesIcon />}
          key={entry.key}
          meta={entry.meta}
          name={entry.skill}
          onExplore={() => open(target)}
          selected={isOpen(target)}
          aligned
          status={entry.status}
        />
      );
    }
    if (entry.kind === 'marketplace') {
      const { marketplace } = entry;
      const local = marketplace.name === LOCAL_MARKETPLACE;
      const placeholder = marketplace === LOCAL_PLACEHOLDER;
      const target: Detail = { kind: 'marketplace', name: marketplace.name };
      const updateStatus = marketplaceUpdateMap.get(marketplace.name);
      const updateNeeds =
        updateStatus?.status === 'incompatible'
          ? updateStatus.min_clio_version
            ? t`Update requires CLIO ${ph({ version: updateStatus.min_clio_version })}`
            : t`Update requires a newer CLIO version`
          : updateStatus?.status === 'error' && updateStatus.message
            ? updateStatus.message
            : undefined;
      return (
        <ExtensionRow
          icon={<BoxIcon />}
          key={entry.key}
          meta={entry.meta}
          name={marketplace.name}
          needs={updateNeeds}
          onDelete={
            !marketplace.default && !local ? () => manager.requestUninstall(marketplace) : undefined
          }
          onExplore={() => open(target)}
          selected={isOpen(target)}
          slot={
            placeholder ? undefined : marketplaceSlot(marketplace, entry.pendingUpdates, manager)
          }
          aligned
          status={entry.status}
          title={entry.title}
          actions={
            <>
              {!marketplace.default && !local ? (
                <IconButton
                  disabled={manager.busy}
                  icon={<DeleteIcon />}
                  label={t`Uninstall ${ph({ name: marketplace.name })}`}
                  onClick={() => manager.requestUninstall(marketplace)}
                />
              ) : null}
              <MarketplaceActions
                checking={manager.checking(marketplace.name)}
                exportDisabled={!hasLocalItems || exporting}
                name={marketplace.name}
                onAddRemote={local ? manager.openInstall : undefined}
                onBackup={local ? () => setBackup(true) : undefined}
                onCheck={placeholder ? undefined : () => manager.check(marketplace.name)}
                onDetails={
                  local
                    ? () => {
                        open(target);
                        setLocalDetails(true);
                      }
                    : undefined
                }
                onExport={local ? () => void exportMarketplace() : undefined}
                source={local ? undefined : marketplace.source}
              />
            </>
          }
        />
      );
    }
    const target: Detail = { kind: 'mcp', name: entry.name };
    const address = serviceTarget({ saved: entry.saved, server: entry.server });
    // An unavailable connection offers its retry in the slot; otherwise it waits in the hover column.
    const retry = entry.server && entry.status?.tone === 'error' ? entry.server : undefined;
    return (
      <ExtensionRow
        icon={entry.remote ? <GlobeIcon /> : <PlugIcon />}
        key={entry.key}
        meta={entry.meta}
        name={entry.title}
        onDelete={entry.saved ? () => setAskingRemove(entry.key) : undefined}
        onExplore={() => open(target)}
        selected={isOpen(target)}
        aligned
        status={entry.status}
        confirm={
          entry.saved && askingRemove === entry.key ? (
            <RowConfirm
              action={t`Remove`}
              busyAction={t`Removing…`}
              onConfirm={() => removeSaved.mutateAsync(entry.saved!)}
              onKeep={() => setAskingRemove('')}
              question={t`Remove ${ph({ title: entry.title })}?`}
            />
          ) : undefined
        }
        slot={
          retry ? (
            <SlotButton
              disabled={reconnect.isPending}
              label={t`Reconnect ${ph({ title: entry.title })}`}
              onClick={() => reconnect.mutate(retry)}
            >
              {t`Reconnect`}
            </SlotButton>
          ) : undefined
        }
        actions={
          <>
            {entry.server && !retry ? (
              <IconButton
                disabled={reconnect.isPending}
                icon={<RefreshIcon />}
                label={t`Reconnect ${ph({ title: entry.title })}`}
                onClick={() => reconnect.mutate(entry.server!)}
              />
            ) : null}
            {entry.saved ? (
              <IconButton
                icon={<DeleteIcon />}
                label={t`Remove ${ph({ title: entry.title })}`}
                onClick={() => setAskingRemove(entry.key)}
              />
            ) : null}
          </>
        }
        menu={
          entry.saved?.transport !== undefined && entry.remote ? (
            <>
              <DropdownMenuItem onSelect={() => setSigning(entry.name)}>
                <KeyRoundIcon aria-hidden="true" />
                {t`Sign in…`}
              </DropdownMenuItem>
              {address ? (
                <DropdownMenuItem onSelect={() => copyAddress(address.full)}>
                  <CopyIcon aria-hidden="true" />
                  {t`Copy address`}
                </DropdownMenuItem>
              ) : null}
            </>
          ) : address ? (
            <DropdownMenuItem onSelect={() => copyAddress(address.full)}>
              <CopyIcon aria-hidden="true" />
              {entry.remote ? t`Copy address` : t`Copy command`}
            </DropdownMenuItem>
          ) : undefined
        }
      />
    );
  };

  const discoverRow = (item: DiscoverItem) => {
    const target: Detail = { kind: 'discover', key: item.key };
    return (
      <ExtensionRow
        icon={item.icon}
        key={item.key}
        meta={item.meta}
        name={item.title}
        onExplore={() => open(target)}
        selected={isOpen(target)}
        slot={
          <SlotButton
            disabled={supported !== true}
            label={t`${ph({ action: item.action.label })} ${ph({ name: item.title })}`}
            onClick={item.action.run}
            reason={
              supported === false
                ? t`Installing needs a newer agent service`
                : t`Checking the agent service…`
            }
          >
            {item.action.label}
          </SlotButton>
        }
        aligned
      />
    );
  };

  // DC-D2: Discover is the whole catalog as cards; one that is on reads "Enabled".
  const catalogEntries = entries.filter(
    (entry): entry is CatalogEntry =>
      entry.kind === 'connector' && entry.connector.source !== 'custom',
  );
  // A clio-kit connector is in Discover until it is enabled (LZ-D9).
  const yoursEntries = entries.filter(
    (entry) => entry.kind !== 'connector' || listedInYours(entry.connector),
  );
  const operationalIds = useOperationalPluginIds(supported === true);
  // Split installed plugins by role rather than source:
  // 1) CLIO's own operational plugins (clio-builtin + default agent layers), collapsed by default;
  // 2) Optional / domain plugins (connector-backed first, then optional shipped plugins);
  // 3) External plugins from marketplaces the person added (always visible on Plugins tab).
  const operationalPlugins: ExtensionEntry[] = [];
  const optionalConnectors: ExtensionEntry[] = [];
  const optionalPlugins: ExtensionEntry[] = [];
  const externalPlugins: ExtensionEntry[] = [];
  const nonPluginEntries: ExtensionEntry[] = [];
  for (const entry of yoursEntries) {
    if (type !== 'plugins') {
      nonPluginEntries.push(entry);
    } else if (entry.kind === 'plugin') {
      if (!isShippedPlugin(entry.plugin, installed)) {
        externalPlugins.push(entry);
      } else if (isOperationalPlugin(entry.plugin, operationalIds)) {
        operationalPlugins.push(entry);
      } else {
        optionalPlugins.push(entry);
      }
    } else {
      optionalConnectors.push(entry);
    }
  }
  operationalPlugins.sort((a, b) =>
    a.kind === 'plugin' && b.kind === 'plugin' ? a.plugin.id.localeCompare(b.plugin.id) : 0,
  );
  optionalPlugins.sort((a, b) =>
    a.kind === 'plugin' && b.kind === 'plugin' ? a.plugin.id.localeCompare(b.plugin.id) : 0,
  );
  const allOptionalPlugins = [...optionalConnectors, ...optionalPlugins];
  const brandName = useSettingsBrandName();
  const showExternalGroup =
    externalPlugins.length > 0 || (type === 'plugins' && !term);
  const operationalExpanded = builtInOpen || Boolean(term);
  const operationalHeading = plural(operationalPlugins.length, {
    one: `${brandName} (# plugin)`,
    other: `${brandName} (# plugins)`,
  });
  const optionalHeading = plural(allOptionalPlugins.length, {
    one: 'Optional (# plugin)',
    other: 'Optional (# plugins)',
  });
  const externalHeading = plural(externalPlugins.length, {
    one: 'External (# plugin)',
    other: 'External (# plugins)',
  });
  const marketplaceUpdateBar =
    type === 'marketplaces' ? (
      <div
        className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs"
        data-slot="marketplace-updates-bar"
      >
        <div className="min-w-0 flex-1 text-muted-foreground">
          {marketplaceUpdatesQuery.isFetching && !marketplaceUpdatesQuery.data ? (
            <span>{t`Checking for updates…`}</span>
          ) : marketplaceUpdatesQuery.isError ? (
            <span className="truncate" title={marketplaceUpdatesQuery.error.message}>
              {marketplaceUpdatesQuery.error.message}
            </span>
          ) : updatableMarketplaces.length > 0 ? (
            <span className="font-medium text-foreground">
              {plural(updatableMarketplaces.length, {
                one: '# update',
                other: '# updates',
              })}
            </span>
          ) : incompatibleMarketplace ? (
            <span>
              {incompatibleRequiredVersion
                ? t`Update held: requires CLIO ${ph({ version: incompatibleRequiredVersion })}`
                : t`Update held: requires a newer CLIO version`}
            </span>
          ) : failedMarketplaceCheck ? (
            <span className="truncate" title={failedMarketplaceMessage}>
              {failedMarketplaceMessage}
            </span>
          ) : (
            <span>{t`Up to date`}</span>
          )}
        </div>
        <button
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
          data-slot="marketplace-reload-button"
          disabled={manager.busy || marketplaceUpdatesQuery.isFetching}
          onClick={() => {
            if (updatableMarketplaces.length > 0) {
              void manager.reloadMany(updatableMarketplaces);
            } else {
              void marketplaceUpdatesQuery.refetch();
            }
          }}
          type="button"
        >
          <RefreshIcon aria-hidden="true" className="size-3.5" />
          <span>
            {manager.reloading
              ? t`Reloading…`
              : updatableMarketplaces.length > 0
                ? t`Reload all`
                : t`Reload`}
          </span>
        </button>
      </div>
    ) : null;

  const yours = loadError ? (
    <div title={loadError.message}>
      <StateView
        action={{
          label: t`Retry`,
          onClick: () => {
            void catalog.refetch();
            void marketplaces.refetch();
          },
        }}
        kind="error"
        size="row"
        title={t`Extensions couldn’t be loaded.`}
      />
    </div>
  ) : loading ? (
    <StateView kind="loading" size="row" title={t`Loading extensions…`} />
  ) : nothingInstalled && !term ? (
    <StateView
      action={{ label: t`Add a marketplace`, onClick: manager.openInstall }}
      kind="empty"
      secondaryAction={{ label: t`Discover`, onClick: () => changeView('discover') }}
      size="row"
      title={t`No extensions yet.`}
    />
  ) : type !== 'plugins' ? (
    nonPluginEntries.length ? (
      <>
        {marketplaceUpdateBar}
        <ItemList label={t`Extensions`}>{nonPluginEntries.map(row)}</ItemList>
      </>
    ) : (
      <>
        {marketplaceUpdateBar}
        <StateView
          kind="empty"
          size="row"
          title={term ? t`No extensions match “${term}”.` : EMPTY_TITLES[type]}
        />
      </>
    )
  ) : !operationalPlugins.length && !allOptionalPlugins.length && !showExternalGroup ? (
    <StateView
      kind="empty"
      size="row"
      title={term ? t`No extensions match “${term}”.` : EMPTY_TITLES[type]}
    />
  ) : (
    <>
      {operationalPlugins.length ? (
        <div data-slot="operational-plugins-group">
          <button
            aria-expanded={operationalExpanded}
            className="mb-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-meta font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            data-slot="shipped-plugins-toggle"
            onClick={() => setBuiltInOpen((open) => !open)}
            type="button"
          >
            {operationalExpanded ? (
              <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span>{operationalHeading}</span>
          </button>
          {operationalExpanded ? (
            <ItemList label={operationalHeading}>{operationalPlugins.map(row)}</ItemList>
          ) : null}
        </div>
      ) : null}
      {allOptionalPlugins.length ? (
        <div
          className={operationalPlugins.length ? 'mt-4' : ''}
          data-slot="optional-plugins-group"
        >
          <div className="mb-1 px-1 py-1 text-meta font-medium text-muted-foreground">
            {optionalHeading}
          </div>
          <ItemList label={optionalHeading}>{allOptionalPlugins.map(row)}</ItemList>
        </div>
      ) : null}
      {showExternalGroup ? (
        <div
          className={operationalPlugins.length || allOptionalPlugins.length ? 'mt-4' : ''}
          data-slot="external-plugins-group"
        >
          <div className="mb-1 px-1 py-1 text-meta font-medium text-muted-foreground">
            {externalHeading}
          </div>
          {externalPlugins.length ? (
            <ItemList label={externalHeading}>{externalPlugins.map(row)}</ItemList>
          ) : (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {t`No external plugins installed yet. Add a marketplace to install your own.`}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
  const shownCurated = curated.filter(matches);
  const catalogHeading =
    type === 'plugins'
      ? t`Catalog plugins`
      : type === 'mcp'
        ? t`Catalog connectors`
        : t`Catalog plugins and connectors`;
  const showRegistry = type === 'mcp';
  const discover = (
    <>
      {type !== 'marketplaces' && type !== 'skills' && catalogEntries.length ? (
        <DiscoverCatalog
          entries={catalogEntries}
          isOpen={(connector) => isOpen({ kind: 'connector', id: connector.id })}
          label={catalogHeading}
          onOpen={(connector) => open({ kind: 'connector', id: connector.id })}
          shippedMarketplace={installed.find((row) => row.default)?.name}
          showAll={Boolean(term)}
          supported={supported}
        />
      ) : null}
      {shownCurated.length ? (
        <>
          <SettingsGroupLabel>
            {type === 'mcp' ? t`MCP servers you add yourself` : t`Suggested`}
          </SettingsGroupLabel>
          <ItemList label={t`Suggested extensions`}>{shownCurated.map(discoverRow)}</ItemList>
        </>
      ) : null}
      {showRegistry ? (
        <McpRegistrySection
          cursor={cursor}
          items={registryItems}
          onCursor={setCursor}
          onSearch={() => {
            setRegistrySearch(term);
            setCursor('');
          }}
          query={term}
          registry={registry}
          renderItem={discoverRow}
          searched={registrySearch}
        />
      ) : null}
      {!shownCurated.length && !showRegistry ? (
        <StateView kind="empty" size="row" title={t`No suggestions match.`} />
      ) : null}
    </>
  );

  const list = (
    <div
      className="@container/ext min-w-0 pt-4 pr-5 pb-17 sm:pr-7"
      onKeyDown={newItemKey(
        supported === true
          ? () => (type === 'marketplaces' ? manager.openInstall() : setAdding(defaultAdd(type)))
          : undefined,
      )}
    >
      <ExtensionScopeHeading />
      {supported === true ? <OfferListRow /> : null}
      <ExtensionToolbar
        onAdd={setAdding}
        onAddMarketplace={manager.openInstall}
        onSearchChange={(next) => {
          setSearch(next);
          // An emptied field browses the Registry again instead of the last query's page.
          if (!next.trim()) {
            setRegistrySearch('');
            setCursor('');
          }
        }}
        onSearchSubmit={(next) => {
          setRegistrySearch(next.trim());
          setCursor('');
        }}
        onTypeChange={changeType}
        onViewChange={changeView}
        search={search}
        supported={supported}
        type={type}
        view={view}
      />
      {catalog.data?.default_marketplace_error ? (
        <div className="mt-3" title={catalog.data.default_marketplace_error.message}>
          <StateView
            kind="error"
            size="row"
            title={t`The shipped marketplace couldn’t be installed; other marketplaces still work.`}
          />
        </div>
      ) : null}
      <div className="mt-3">{view === 'yours' ? yours : discover}</div>
      {manager.report}
    </div>
  );

  return (
    <div
      className="-mt-4 -mr-5 -mb-17 flex min-w-0 sm:-mr-7"
      data-slot="extension-library"
      ref={paneRoot}
      style={
        paneHeight
          ? ({
              minHeight: paneHeight,
              ['--ext-pane-h' as string]: `${paneHeight}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <ListDetailLayout className="min-w-0 flex-1 items-stretch" detail={pane} list={list} />
      {manager.dialogs}
      {backup ? (
        <BackupDialog
          exporting={exporting}
          hasLocalItems={hasLocalItems}
          onClose={() => setBackup(false)}
          onExport={() => void exportMarketplace()}
        />
      ) : null}
      {adding ? (
        <ExtensionAddDialog
          choice={adding}
          connections={services}
          key={`${scope}:${adding.kind}`}
          onClose={() => setAdding(undefined)}
          onSaved={invalidate}
          onSignIn={setSigning}
        />
      ) : null}
      {signing ? (
        <McpSignInDialog
          key={`${scope}:${signing}`}
          name={signing}
          onClose={() => setSigning(undefined)}
          onConnected={() => void invalidateConnectors()}
          title={
            connectors.find((row) => row.id === signing)?.name ??
            services.find((row) => row.name === signing)?.label
          }
        />
      ) : null}
      <RemoveSavedMcpDialog
        onClose={() => {
          if (removing && detail?.kind === 'mcp' && detail.name === removing.name) close();
          setRemoving(undefined);
        }}
        service={removing}
      />
    </div>
  );
}
