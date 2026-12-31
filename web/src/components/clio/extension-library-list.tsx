import type {
  MarketplaceUpdateStatus,
  McpServerDefinition,
  PluginMarketplace,
  PluginPage,
  SavedMcpService,
} from '@clio/core/v3';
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
import { DropdownMenuItem } from '@clio/view-kit/react/dropdown-menu';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { isOperationalPlugin, useOperationalPluginIds } from '@/hooks/use-session-agent';
import {
  copyAddress,
  copyReference,
  isShippedPlugin,
  LOCAL_MARKETPLACE,
  LOCAL_PLACEHOLDER,
  type ExtensionEntry,
  type ExtensionType,
} from '@/lib/extension-library-entries';
import { DeleteIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { serviceTarget } from '@/lib/mcp-service-presentation';
import { ConnectorLogo } from './connector-need-rows';
import { ExtensionRow, SlotButton } from './extension-parts';
import { PluginIcon } from './installed-plugin-list';
import { marketplaceSlot, type MarketplaceManager } from './marketplace-manager';
import { MarketplaceActions } from './marketplace-actions';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList } from './primitives/item-row';
import { RowConfirm } from './primitives/row-confirm';
import { StateView } from '@clio/view-kit/react/state-view';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

export type ExtensionDetail =
  | { kind: 'connector'; id: string }
  | { kind: 'plugin'; ref: string; pending: boolean; skill?: string }
  | { kind: 'mine'; ref: string }
  | { kind: 'marketplace'; name: string }
  | { kind: 'mcp'; name: string }
  | { kind: 'discover'; key: string };

const EMPTY_TITLES: Record<ExtensionType, string> = {
  plugins: t`No plugins yet.`,
  mine: t`No plugins of your own yet.`,
  marketplaces: t`No marketplaces yet.`,
  mcp: t`No tool server connections yet.`,
  skills: t`No skills yet.`,
};

export interface ExtensionLibraryYoursProps {
  type: ExtensionType;
  term: string;
  entries: readonly ExtensionEntry[];
  installed: readonly PluginMarketplace[];
  marketplaceFor: (name: string) => PluginMarketplace | undefined;
  marketplaceUpdateMap: ReadonlyMap<string, MarketplaceUpdateStatus>;
  marketplaceUpdatesFetching: boolean;
  marketplaceUpdatesHasData: boolean;
  marketplaceUpdatesError: Error | null;
  updatableMarketplaces: readonly string[];
  incompatibleMarketplace: MarketplaceUpdateStatus | undefined;
  incompatibleRequiredVersion: string;
  failedMarketplaceCheck: MarketplaceUpdateStatus | undefined;
  failedMarketplaceMessage: string;
  onRefetchMarketplaceUpdates: () => void;
  unavailablePageByPlugin: ReadonlyMap<string, PluginPage>;
  pluginPagesFetching: boolean;
  onRetryPluginPages: () => void;
  supported: boolean | undefined;
  builtInOpen: boolean;
  onToggleBuiltInOpen: () => void;
  loadError: Error | null;
  loading: boolean;
  nothingInstalled: boolean;
  onRetryLoad: () => void;
  onChangeToDiscover: () => void;
  isOpen: (detail: ExtensionDetail) => boolean;
  onOpen: (detail: ExtensionDetail) => void;
  manager: MarketplaceManager;
  enablingConnector: boolean;
  onEnableConnector: (id: string) => void;
  reconnecting: boolean;
  onReconnectServer: (server: McpServerDefinition) => void;
  askingRemove: string;
  onAskRemove: (key: string) => void;
  onRemoveSaved: (saved: SavedMcpService) => Promise<unknown>;
  onSignIn: (name: string) => void;
  hasLocalItems: boolean;
  exporting: boolean;
  onBackup: () => void;
  onLocalDetails: () => void;
  onExportMarketplace: () => void;
  compact?: boolean;
}

export function ExtensionLibraryYours({
  type,
  term,
  entries,
  installed,
  marketplaceFor,
  marketplaceUpdateMap,
  marketplaceUpdatesFetching,
  marketplaceUpdatesHasData,
  marketplaceUpdatesError,
  updatableMarketplaces,
  incompatibleMarketplace,
  incompatibleRequiredVersion,
  failedMarketplaceCheck,
  failedMarketplaceMessage,
  onRefetchMarketplaceUpdates,
  unavailablePageByPlugin,
  pluginPagesFetching,
  onRetryPluginPages,
  supported,
  builtInOpen,
  onToggleBuiltInOpen,
  loadError,
  loading,
  nothingInstalled,
  onRetryLoad,
  onChangeToDiscover,
  isOpen,
  onOpen,
  manager,
  enablingConnector,
  onEnableConnector,
  reconnecting,
  onReconnectServer,
  askingRemove,
  onAskRemove,
  onRemoveSaved,
  onSignIn,
  hasLocalItems,
  exporting,
  onBackup,
  onLocalDetails,
  onExportMarketplace,
  compact = false,
}: ExtensionLibraryYoursProps) {
  const operationalIds = useOperationalPluginIds(supported === true);
  const brandName = useSettingsBrandName();

  const row = (entry: ExtensionEntry) => {
    if (entry.kind === 'connector') {
      const target: ExtensionDetail = { kind: 'connector', id: entry.connector.id };
      const canEnable =
        !entry.connector.enabled &&
        !entry.connector.unavailable &&
        entry.connector.state.status !== 'starting';
      return (
        <ExtensionRow
          compact={compact}
          icon={<ConnectorLogo className="size-5 text-[9px]" connector={entry.connector} />}
          key={entry.key}
          meta={entry.meta}
          description={entry.description}
          needs={entry.needs}
          name={entry.title}
          onExplore={() => onOpen(target)}
          selected={isOpen(target)}
          slot={
            canEnable ? (
              <SlotButton
                disabled={enablingConnector}
                label={t`Enable ${ph({ name: entry.title })}`}
                onClick={() => onEnableConnector(entry.connector.id)}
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
      const target: ExtensionDetail = {
        kind: 'plugin',
        ref: plugin.ref,
        pending: plugin.pending_trust,
      };
      const unavailablePage = unavailablePageByPlugin.get(plugin.ref);
      const unavailableReason = plugin.unavailable?.message;
      const unavailableHint =
        plugin.unavailable?.fix && unavailableReason
          ? `${unavailableReason} ${plugin.unavailable.fix}`
          : unavailableReason;
      return (
        <ExtensionRow
          compact={compact}
          description={entry.description}
          icon={<PluginIcon kind={plugin.kind} />}
          key={entry.key}
          meta={entry.meta}
          name={entry.title}
          needs={
            unavailableReason
              ? unavailableReason
              : unavailablePage
                ? unavailablePage.reason || t`Its page is currently unavailable.`
                : undefined
          }
          onExplore={() => onOpen(target)}
          selected={isOpen(target)}
          aligned
          slot={
            unavailableReason ? (
              <SlotButton
                disabled
                label={t`${ph({ name: entry.title })} unavailable`}
                onClick={() => {}}
                reason={unavailableHint}
              >
                {t`Unavailable`}
              </SlotButton>
            ) : unavailablePage ? (
              <SlotButton
                disabled={pluginPagesFetching}
                label={t`Retry ${ph({ name: entry.title })}`}
                onClick={onRetryPluginPages}
              >
                {t`Retry`}
              </SlotButton>
            ) : undefined
          }
          status={
            unavailableReason
              ? { tone: 'inactive', label: t`Unavailable` }
              : unavailablePage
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
      const target: ExtensionDetail = {
        kind: 'plugin',
        ref: entry.plugin.ref,
        pending: entry.plugin.pending_trust,
        skill: entry.skill,
      };
      return (
        <ExtensionRow
          compact={compact}
          icon={<SparklesIcon />}
          key={entry.key}
          meta={entry.meta}
          name={entry.skill}
          onExplore={() => onOpen(target)}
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
      const target: ExtensionDetail = { kind: 'marketplace', name: marketplace.name };
      const updateStatus = marketplaceUpdateMap.get(marketplace.name);
      const updateNeeds =
        updateStatus?.status === 'incompatible'
          ? updateStatus.min_clio_version
            ? t`Update requires ${ph({ agent: vocab.agent })} ${ph({ version: updateStatus.min_clio_version })}`
            : t`Update requires a newer ${ph({ agent: vocab.agent })} version`
          : updateStatus?.status === 'error' && updateStatus.message
            ? updateStatus.message
            : undefined;
      return (
        <div key={entry.key}>
          <ExtensionRow
            compact={compact}
            icon={<BoxIcon />}
            meta={entry.meta}
            name={marketplace.name}
            needs={updateNeeds}
            onDelete={
              !marketplace.default && !local
                ? () => manager.requestUninstall(marketplace)
                : undefined
            }
            onExplore={() => onOpen(target)}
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
                  onBackup={local ? onBackup : undefined}
                  onCheck={placeholder ? undefined : () => manager.check(marketplace.name)}
                  onDetails={
                    local
                      ? () => {
                          onOpen(target);
                          onLocalDetails();
                        }
                      : undefined
                  }
                  onExport={local ? onExportMarketplace : undefined}
                  source={local ? undefined : marketplace.source}
                />
              </>
            }
          />
        </div>
      );
    }
    const target: ExtensionDetail = { kind: 'mcp', name: entry.name };
    const address = serviceTarget({ saved: entry.saved, server: entry.server });
    // An unavailable connection offers its retry in the slot; otherwise it waits in the hover column.
    const retry = entry.server && entry.status?.tone === 'error' ? entry.server : undefined;
    return (
      <ExtensionRow
        compact={compact}
        icon={entry.remote ? <GlobeIcon /> : <PlugIcon />}
        key={entry.key}
        meta={entry.meta}
        name={entry.title}
        onDelete={entry.saved ? () => onAskRemove(entry.key) : undefined}
        onExplore={() => onOpen(target)}
        selected={isOpen(target)}
        aligned
        status={entry.status}
        confirm={
          entry.saved && askingRemove === entry.key ? (
            <RowConfirm
              action={t`Remove`}
              busyAction={t`Removing…`}
              onConfirm={() => onRemoveSaved(entry.saved!)}
              onKeep={() => onAskRemove('')}
              question={t`Remove ${ph({ title: entry.title })}?`}
            />
          ) : undefined
        }
        slot={
          retry ? (
            <SlotButton
              disabled={reconnecting}
              label={t`Reconnect ${ph({ title: entry.title })}`}
              onClick={() => onReconnectServer(retry)}
            >
              {t`Reconnect`}
            </SlotButton>
          ) : undefined
        }
        actions={
          <>
            {entry.server && !retry ? (
              <IconButton
                disabled={reconnecting}
                icon={<RefreshIcon />}
                label={t`Reconnect ${ph({ title: entry.title })}`}
                onClick={() => onReconnectServer(entry.server!)}
              />
            ) : null}
            {entry.saved ? (
              <IconButton
                icon={<DeleteIcon />}
                label={t`Remove ${ph({ title: entry.title })}`}
                onClick={() => onAskRemove(entry.key)}
              />
            ) : null}
          </>
        }
        menu={
          entry.saved?.transport !== undefined && entry.remote ? (
            <>
              <DropdownMenuItem onSelect={() => onSignIn(entry.name)}>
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

  // Split installed plugins by role rather than source:
  // 1) CLIO's own operational plugins (clio-builtin + default agent layers), collapsed by default;
  // 2) Optional / domain plugins (connector-backed first, then optional shipped plugins);
  // 3) External plugins from marketplaces the person added (always visible on Plugins tab).
  const operationalPlugins: ExtensionEntry[] = [];
  const optionalConnectors: ExtensionEntry[] = [];
  const optionalPlugins: ExtensionEntry[] = [];
  const externalPlugins: ExtensionEntry[] = [];
  const nonPluginEntries: ExtensionEntry[] = [];
  for (const entry of entries) {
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
  const showExternalGroup = externalPlugins.length > 0 || (type === 'plugins' && !term);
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
          {marketplaceUpdatesFetching && !marketplaceUpdatesHasData ? (
            <span>{t`Checking for updates…`}</span>
          ) : marketplaceUpdatesError ? (
            <span className="truncate">{marketplaceUpdatesError.message}</span>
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
                ? t`Update held: requires ${ph({ agent: vocab.agent })} ${ph({ version: incompatibleRequiredVersion })}`
                : t`Update held: requires a newer ${ph({ agent: vocab.agent })} version`}
            </span>
          ) : failedMarketplaceCheck ? (
            <span className="truncate">{failedMarketplaceMessage}</span>
          ) : (
            <span>{t`Up to date`}</span>
          )}
        </div>
        <button
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
          data-slot="marketplace-reload-button"
          disabled={manager.busy || marketplaceUpdatesFetching}
          onClick={() => {
            if (updatableMarketplaces.length > 0) {
              void manager.reloadMany([...updatableMarketplaces]);
            } else {
              onRefetchMarketplaceUpdates();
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

  if (loadError) {
    return (
      <div data-hint={loadError.message}>
        <StateView
          action={{ label: t`Retry`, onClick: onRetryLoad }}
          kind="error"
          size="row"
          title={t`Extensions couldn’t be loaded.`}
        />
      </div>
    );
  }
  if (loading) {
    return <StateView kind="loading" size="row" title={t`Loading extensions…`} />;
  }
  if (nothingInstalled && !term) {
    return (
      <StateView
        action={{ label: t`Add a marketplace`, onClick: manager.openInstall }}
        kind="empty"
        secondaryAction={{ label: t`Discover`, onClick: onChangeToDiscover }}
        size="row"
        title={t`No extensions yet.`}
      />
    );
  }
  if (type !== 'plugins') {
    return nonPluginEntries.length ? (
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
    );
  }
  if (!operationalPlugins.length && !allOptionalPlugins.length && !showExternalGroup) {
    return (
      <StateView
        kind="empty"
        size="row"
        title={term ? t`No extensions match “${term}”.` : EMPTY_TITLES[type]}
      />
    );
  }

  return (
    <>
      {operationalPlugins.length ? (
        <div data-slot="operational-plugins-group">
          <button
            aria-expanded={operationalExpanded}
            className="mb-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-meta font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            data-slot="shipped-plugins-toggle"
            onClick={onToggleBuiltInOpen}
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
        <div className={operationalPlugins.length ? 'mt-4' : ''} data-slot="optional-plugins-group">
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
            <p className="px-1 py-2 text-xs text-muted-foreground" data-slot="empty-note">
              {t`No external plugins installed yet. Add a marketplace to install your own.`}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
}
