import type {
  MarketplaceUpdateStatus,
  PluginEntry,
  PluginMarketplace,
} from '@clio/core/v3';
import { BoxIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  LOCAL_MARKETPLACE,
  formatName,
  isGitMarketplace,
  marketplacePendingTrust,
  marketplacePendingTrustLabel,
  marketplaceRow,
  marketplaceShipped,
  marketplaceTitle,
} from '@/lib/extension-library-entries';
import { DeleteIcon, RefreshIcon } from '@/lib/icon-vocabulary';
import { TrustBanner } from './extension-parts';
import { InstalledPluginList } from './installed-plugin-list';
import { MarketplaceActions } from './marketplace-actions';
import { DetailPane } from './primitives/detail-pane';
import { IconButton } from './primitives/icon-button';
import { KeyValueGrid } from './primitives/key-value-grid';
import { StatusIndicator } from './primitives/status-indicator';
import { SettingsGroupLabel } from './settings-row';
import { marketplaceSlot, type MarketplaceManager } from './marketplace-manager';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

/** Where a marketplace comes from and what it holds, beside the list. */
export function MarketplaceDetailPane({
  marketplace,
  plugins,
  manager,
  updateStatus,
  onClose,
  onExplorePlugin,
  onBackup,
  onExport,
  onLocalDetails,
  exportDisabled,
  localCollection,
  placeholder = false,
  className,
}: {
  marketplace: PluginMarketplace;
  plugins: readonly PluginEntry[];
  manager: MarketplaceManager;
  updateStatus?: MarketplaceUpdateStatus;
  onClose: () => void;
  onExplorePlugin: (plugin: PluginEntry) => void;
  onBackup?: () => void;
  onExport?: () => void;
  onLocalDetails?: () => void;
  exportDisabled?: boolean;
  /** The private local library: your agents, skills and plugins. */
  localCollection?: ReactNode;
  /** Your library before anything is saved: nothing to update or check yet. */
  placeholder?: boolean;
  className?: string;
}) {
  const local = marketplace.name === LOCAL_MARKETPLACE;
  const entry = marketplaceRow(marketplace, plugins, updateStatus);
  const pendingUpdates = entry.kind === 'marketplace' ? entry.pendingUpdates : 0;
  const pendingTrust =
    entry.kind === 'marketplace'
      ? entry.pendingTrust
      : marketplacePendingTrust(marketplace, plugins);
  const own = plugins.filter((plugin) => plugin.marketplace === marketplace.name);
  const errors = marketplace.diagnostics.filter((row) => row.severity === 'error').length;
  const name = marketplace.name;
  const [branchEdit, setBranchEdit] = useState<string | null>(null);
  const branchDraft = branchEdit ?? (marketplace.ref || 'main');
  const trimmedBranch = branchDraft.trim();
  const gitSource = !placeholder && isGitMarketplace(marketplace, updateStatus);
  const branchChanged = trimmedBranch !== (marketplace.ref || '') || marketplace.pinned;
  const followDisabled = manager.busy || !trimmedBranch || !branchChanged;
  const followDisabledReason = manager.busy
    ? t`Another marketplace action is running`
    : !trimmedBranch
      ? t`Enter a branch name`
      : !branchChanged
        ? t`Already following ${ph({ branch: marketplace.ref || 'main' })}`
        : undefined;
  const onShippedCommit =
    marketplaceShipped(marketplace) &&
    (!marketplace.floor_commit ||
      !marketplace.commit ||
      marketplace.commit === marketplace.floor_commit);
  const trustStatus: { label: string; tone: 'success' | 'warning' } = !marketplace.trusted
    ? { label: t`Not trusted`, tone: 'warning' }
    : pendingTrust.any
      ? {
          label: marketplacePendingTrustLabel(pendingTrust),
          tone: 'warning',
        }
      : local
        ? { label: t`On this host`, tone: 'success' }
        : onShippedCommit
          ? { label: t`Shipped with the service`, tone: 'success' }
          : gitSource && !marketplace.pinned && marketplace.ref
            ? {
                label: t`Trusted, from ${ph({ branch: marketplace.ref })}`,
                tone: 'success',
              }
            : { label: t`Trusted by you`, tone: 'success' };
  return (
    <DetailPane
      className={className}
      icon={<BoxIcon />}
      onClose={onClose}
      title={marketplaceTitle(marketplace)}
      actions={
        <>
          {!placeholder ? (
            <IconButton
              disabled={manager.busy}
              icon={<RefreshIcon />}
              label={manager.updating(name) ? t`Reloading…` : t`Reload`}
              onClick={() => manager.update(name)}
            />
          ) : null}
          {!marketplace.default && !local ? (
            <IconButton
              disabled={manager.busy}
              icon={<DeleteIcon />}
              label={t`Uninstall`}
              onClick={() => manager.requestUninstall(marketplace)}
            />
          ) : null}
          <MarketplaceActions
            checking={manager.checking(name)}
            exportDisabled={exportDisabled}
            name={name}
            onAddRemote={local ? manager.openInstall : undefined}
            onBackup={local ? onBackup : undefined}
            onCheck={placeholder ? undefined : () => manager.check(name)}
            onDetails={local ? onLocalDetails : undefined}
            onExport={local ? onExport : undefined}
            source={local ? undefined : marketplace.source}
          />
        </>
      }
    >
      <div className="mt-1">
        {!marketplace.trusted || pendingTrust.any ? (
          <TrustBanner
            action={marketplaceSlot(marketplace, pendingUpdates, manager)}
            detail={t`Its plugins can run commands, start servers and run hooks on this service.`}
            message={
              marketplace.trusted
                ? t`An update changes parts that run here. The installed version keeps running until you trust it.`
                : t`Its plugins can run commands and hooks. Trust only sources you know.`
            }
          />
        ) : null}
        {updateStatus?.status === 'incompatible' ? (
          <div
            className="mb-3 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2.5 text-xs text-foreground"
            data-slot="marketplace-compat-banner"
          >
            <p className="font-medium">
              {updateStatus.required_clio_version || updateStatus.min_clio_version
                ? t`Update held: requires ${ph({ agent: vocab.agent })} ${ph({ version: updateStatus.required_clio_version || updateStatus.min_clio_version })}`
                : t`Update held: requires a newer ${ph({ agent: vocab.agent })} version`}
            </p>
            <p className="mt-1 text-muted-foreground">
              {t`The installed version stays active until ${ph({ agent: vocab.agent })} is updated.`}
            </p>
          </div>
        ) : null}
        {updateStatus?.status === 'error' && (updateStatus.message || updateStatus.error) ? (
          <p className="mb-3 text-xs text-muted-foreground" data-slot="marketplace-check-error">
            {updateStatus.message || updateStatus.error}
          </p>
        ) : null}
        <KeyValueGrid
          items={[
            ...(local
              ? []
              : [
                  { label: t`Source`, value: marketplace.source || t`Unknown`, mono: true },
                  { label: t`Format`, value: formatName(marketplace.format) },
                ]),
            ...(gitSource
              ? [
                  {
                    label: t`Branch`,
                    value: marketplace.pinned
                      ? t`Pinned commit`
                      : marketplace.ref || t`Default branch`,
                    mono: !marketplace.pinned && Boolean(marketplace.ref),
                  },
                ]
              : []),
            ...(marketplace.commit
              ? [{ label: t`Commit`, value: marketplace.commit.slice(0, 12), mono: true }]
              : []),
            ...(marketplace.min_clio_version
              ? [
                  {
                    label: t`Min ${ph({ agent: vocab.agent })}`,
                    value: marketplace.min_clio_version,
                    mono: true,
                  },
                ]
              : []),
            {
              label: t`Trust`,
              value: (
                <StatusIndicator
                  className="justify-end"
                  label={trustStatus.label}
                  tone={trustStatus.tone}
                />
              ),
            },
            ...(marketplace.parent ? [{ label: t`Added by`, value: marketplace.parent }] : []),
          ]}
        />
        {gitSource ? (
          <form
            className="mt-3 flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const nextRef = branchDraft.trim();
              if (!nextRef) return;
              manager.configure(name, { ref: nextRef, pinned: false });
              setBranchEdit(null);
            }}
          >
            <label className="sr-only" htmlFor={`branch-${name}`}>
              {t`Followed branch`}
            </label>
            <input
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
              id={`branch-${name}`}
              onChange={(event) => setBranchEdit(event.target.value)}
              // i18n-ignore: an example value in the field's own syntax, not words
              placeholder="main"
              type="text"
              value={branchDraft}
            />
            <span
              className="inline-flex"
              data-hint={followDisabled ? followDisabledReason : undefined}
            >
              <button
                aria-label={
                  followDisabled && followDisabledReason
                    ? `${t`Follow branch`} (${followDisabledReason})`
                    : undefined
                }
                className="h-7 cursor-pointer rounded-md border border-border bg-secondary px-2.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                disabled={followDisabled}
                data-hint={followDisabled ? followDisabledReason : undefined}
                type="submit"
              >
                {manager.configuring(name) ? t`Saving…` : t`Follow branch`}
              </button>
            </span>
          </form>
        ) : null}
        {marketplace.diagnostics.length ? (
          <>
            <SettingsGroupLabel>
              {errors ? plural(errors, { one: '# problem', other: '# problems' }) : t`Notes`}
            </SettingsGroupLabel>
            <ul className="grid gap-1 text-xs">
              {marketplace.diagnostics.map((row, index) => (
                <li
                  className={
                    row.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'
                  }
                  key={`${row.code}:${index}`}
                >
                  {row.message} <span className="font-mono text-muted-foreground">{row.code}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {localCollection ?? (
          <>
            <SettingsGroupLabel>{t`Plugins`}</SettingsGroupLabel>
            <InstalledPluginList
              label={t`Plugins from ${name}`}
              onExplore={onExplorePlugin}
              pending={false}
              plugins={own}
              size="sm"
            />
          </>
        )}
      </div>
    </DetailPane>
  );
}
