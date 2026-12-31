import type { MarketplaceUpdateStatus, PluginEntry, SavedMcpService } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  useConnectorActions,
  useConnectorChanges,
  useConnectors,
  useInvalidateConnectors,
} from '@/hooks/use-connectors';
import { useNow } from '@/hooks/use-now';
import { useRepository } from '@/hooks/use-repository';
import { useWindowContentHeight } from '@/hooks/use-window-content-height';
import { useRemoveSavedMcp, useSavedMcpServices } from '@/hooks/use-saved-mcp-services';
import {
  useExtensionsSupported,
  useInstalledAgents,
  usePluginCatalog,
  usePluginMarketplaces,
  usePluginMarketplaceUpdates,
} from '@/hooks/use-session-agent';
import { invalidatePluginPages, usePluginPagesQuery } from '@/lib/a2ui/plugin-pages';
import { connectionScope } from '@/lib/connection-scope';
import { bundlingPlugin } from '@/lib/connector-plugin';
import { anyConnectorStarting } from '@/lib/connector-presentation';
import {
  defaultAdd,
  extensionEntries,
  isShippedPlugin,
  LOCAL_MARKETPLACE,
  LOCAL_PLACEHOLDER,
  type ExtensionType,
} from '@/lib/extension-library-entries';
import { queryKeys } from '@/lib/query-keys';
import { catalogPluginByReference, unavailablePagesByPluginRef } from '@/lib/plugin-catalog-tree';
import { newItemKey } from '@clio/view-kit/a2ui/settings-row-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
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
import { useMarketplaceManager } from './marketplace-manager';
import { McpSignInDialog } from './mcp-sign-in';
import { PluginDetailPane } from './plugin-explorer';
import { OfferListRow } from './offer-list-row';
import { ListDetailLayout } from './primitives/detail-pane';
import { ItemList } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { PrivateLocalLibrary } from './private-local-library';
import { SettingsGroupLabel } from './settings-row';
import { MarketplaceDetailPane } from './settings-plugins';
import { useMyPluginLibrary } from './my-plugin-library';
import { RemoveSavedMcpDialog } from './settings-saved-mcp';
import { useExtensionLibraryActions } from './use-extension-library-actions';
import { ExtensionLibraryYours, type ExtensionDetail } from './extension-library-list';
import { ph, t } from '@lingui/core/macro';

type Detail = ExtensionDetail;

function requestedSelection(locationState: unknown): {
  state?: Record<string, unknown>;
  selectConnection: string;
  selectPluginRef: string;
} {
  const state =
    locationState && typeof locationState === 'object'
      ? (locationState as Record<string, unknown>)
      : undefined;
  return {
    state,
    selectConnection:
      typeof state?.selectConnection === 'string' ? state.selectConnection.trim() : '',
    selectPluginRef: typeof state?.selectPluginRef === 'string' ? state.selectPluginRef.trim() : '',
  };
}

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
  const [type, setType] = useState<ExtensionType>('plugins');
  const [view, setView] = useState<ExtensionView>('yours');
  const manager = useMarketplaceManager({
    onInstalled: () => {
      setType('marketplaces');
      setView('yours');
    },
  });
  const { exporting, exportMarketplace, invalidate, reconnect } = useExtensionLibraryActions();
  const servers = useQuery({
    queryKey: queryKeys.key('mcp-servers', settings.endpoint, initialWorkspaceId || 'global'),
    queryFn: ({ signal }) => repository.mcpServers(initialWorkspaceId || undefined, signal),
  });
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
  const requested = requestedSelection(location.state);
  const requestReady =
    Boolean(requested.selectConnection || requested.selectPluginRef) &&
    !catalog.isPending &&
    !marketplaces.isPending &&
    !connectorList.isPending;
  const [handledLocation, setHandledLocation] = useState<typeof location>();
  if (requestReady && handledLocation !== location) {
    setHandledLocation(location);
    const { selectConnection, selectPluginRef } = requested;
    const bareConnectorPlugin =
      selectPluginRef && !selectPluginRef.includes('/') ? selectPluginRef : undefined;
    const bareConnectors = bareConnectorPlugin
      ? (connectorRows ?? []).filter((item) => item.plugin === bareConnectorPlugin)
      : [];
    const bareIsUnique =
      bareConnectors.length === 1 &&
      (catalogPlugins ?? []).filter((item) => item.id === bareConnectorPlugin).length <= 1;
    const matchedConnector =
      (connectorRows ?? []).find(
        (item) =>
          (selectConnection && item.id === selectConnection) ||
          (selectPluginRef && item.plugin_ref === selectPluginRef),
      ) ?? (bareIsUnique ? bareConnectors[0] : undefined);
    if (matchedConnector) {
      setType('plugins');
      setView(listedInYours(matchedConnector) ? 'yours' : 'discover');
      setDetail({ kind: 'connector', id: matchedConnector.id });
    } else {
      const matchedPlugin = selectPluginRef
        ? catalogPluginByReference(catalogPlugins ?? [], selectPluginRef)
        : undefined;
      if (matchedPlugin) {
        setType('plugins');
        setView('yours');
        if (isShippedPlugin(matchedPlugin, installed)) setBuiltInOpen(true);
        setDetail({
          kind: 'plugin',
          ref: matchedPlugin.ref,
          pending: matchedPlugin.pending_trust,
        });
      } else if (selectConnection) {
        setType('mcp');
        setView('yours');
        setAdding({ kind: 'remote', title: selectConnection });
      } else if (selectPluginRef.includes('/')) {
        // Not installed for every conversation: a file of the project's, which My plugins has.
        setType('mine');
        setDetail({ kind: 'mine', ref: selectPluginRef });
      } else {
        setType('plugins');
        setView('yours');
        setSearch(selectPluginRef);
      }
    }
  }
  useEffect(() => {
    if (!requestReady) return;
    const {
      selectConnection: _c,
      selectPluginRef: _p,
      ...rest
    } = requestedSelection(location.state).state ?? {};
    void navigate(location, {
      replace: true,
      state: Object.keys(rest).length ? rest : null,
    });
  }, [location, navigate, requestReady]);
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
    incompatibleMarketplace?.required_clio_version ||
    incompatibleMarketplace?.min_clio_version ||
    '';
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
    // My plugins has one list and panes of its own.
    if (next === 'mine' || type === 'mine') setDetail(undefined);
    setCursor('');
  };
  const paneClass = 'sticky top-0 self-start h-(--ext-pane-h,min(80dvh,57rem))';
  const own = useMyPluginLibrary({
    active: type === 'mine',
    workspaceId: initialWorkspaceId ?? '',
    selected: detail?.kind === 'mine' ? detail.ref : '',
    term,
    compact: Boolean(detail),
    paneClassName: paneClass,
    onOpen: (ref) => open({ kind: 'mine', ref }),
    onClose: close,
  });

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
    if (detail.kind === 'mine') return own.pane;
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
  const unavailablePageByPlugin = unavailablePagesByPluginRef(
    pluginPages.data ?? [],
    catalogPlugins ?? [],
  );
  const retryPluginPages = () => {
    invalidatePluginPages(queryClient, scope);
    void pluginPages.refetch();
  };

  const compact = Boolean(pane);
  const discoverRow = (item: DiscoverItem) => {
    const target: Detail = { kind: 'discover', key: item.key };
    return (
      <ExtensionRow
        compact={compact}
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
  const yours = (
    <ExtensionLibraryYours
      askingRemove={askingRemove}
      builtInOpen={builtInOpen}
      compact={compact}
      enablingConnector={connectorActions.enable.isPending}
      entries={yoursEntries}
      exporting={exporting}
      failedMarketplaceCheck={failedMarketplaceCheck}
      failedMarketplaceMessage={failedMarketplaceMessage}
      hasLocalItems={hasLocalItems}
      incompatibleMarketplace={incompatibleMarketplace}
      incompatibleRequiredVersion={incompatibleRequiredVersion}
      installed={installed}
      isOpen={isOpen}
      loadError={loadError}
      loading={loading}
      manager={manager}
      marketplaceFor={marketplaceFor}
      marketplaceUpdateMap={marketplaceUpdateMap}
      marketplaceUpdatesError={marketplaceUpdatesQuery.error}
      marketplaceUpdatesFetching={marketplaceUpdatesQuery.isFetching}
      marketplaceUpdatesHasData={Boolean(marketplaceUpdatesQuery.data)}
      nothingInstalled={nothingInstalled}
      onAskRemove={setAskingRemove}
      onBackup={() => setBackup(true)}
      onChangeToDiscover={() => changeView('discover')}
      onEnableConnector={(id) => connectorActions.enable.mutate(id)}
      onExportMarketplace={() => void exportMarketplace()}
      onLocalDetails={() => setLocalDetails(true)}
      onOpen={open}
      onReconnectServer={(server) => reconnect.mutate(server)}
      onRefetchMarketplaceUpdates={() => void marketplaceUpdatesQuery.refetch()}
      onRemoveSaved={(saved) => removeSaved.mutateAsync(saved)}
      onRetryLoad={() => {
        void catalog.refetch();
        void marketplaces.refetch();
      }}
      onRetryPluginPages={retryPluginPages}
      onSignIn={setSigning}
      onToggleBuiltInOpen={() => setBuiltInOpen((open) => !open)}
      pluginPagesFetching={pluginPages.isFetching}
      reconnecting={reconnect.isPending}
      supported={supported}
      term={term}
      type={type}
      unavailablePageByPlugin={unavailablePageByPlugin}
      updatableMarketplaces={updatableMarketplaces}
    />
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
          compact={compact}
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
            {type === 'mcp' ? t`Tool servers you add yourself` : t`Suggested`}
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
      className="@container/ext min-w-0 pt-4 pb-17"
      onKeyDown={newItemKey(
        supported === true
          ? () => (type === 'marketplaces' ? manager.openInstall() : setAdding(defaultAdd(type)))
          : undefined,
      )}
    >
      <ExtensionScopeHeading />
      {supported === true && !compact ? <OfferListRow /> : null}
      <ExtensionToolbar
        compact={compact}
        onAdd={setAdding}
        onAddMarketplace={manager.openInstall}
        onAskPlugin={own.ask}
        onStartPlugin={own.start}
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
        <div className="mt-3" data-hint={catalog.data.default_marketplace_error.message}>
          <StateView
            kind="error"
            size="row"
            title={t`The shipped marketplace couldn’t be installed; other marketplaces still work.`}
          />
        </div>
      ) : null}
      <div className="mt-3">{type === 'mine' ? own.list : view === 'yours' ? yours : discover}</div>
      {manager.report}
    </div>
  );

  return (
    <div
      className="-mt-4 -mb-17 flex min-w-0"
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
      <ListDetailLayout
        className="min-w-0 flex-1 items-stretch"
        compactList
        detail={pane}
        list={list}
      />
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
      {own.dialog}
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
