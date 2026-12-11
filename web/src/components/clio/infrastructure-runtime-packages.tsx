import type {
  InfrastructureOperation,
  RuntimeEcosystem,
  RuntimeEcosystemState,
  RuntimePackage,
} from '@clio/core/v3';
import { PackageIcon, SearchIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  INSTALLABLE_ECOSYSTEMS,
  useRuntimePackages,
  type RuntimePackagesState,
} from '@/hooks/use-runtime-packages';
import { vocab } from '@/lib/brand-vocabulary';
import { formatBytes } from '@/lib/format';
import { AddIcon } from '@/lib/icon-vocabulary';
import { NPM_DEPENDS_ON_PYTHON, NPM_MISSING } from '@/lib/managed-packages-preparation';
import { InfraFilterMenu, InfraSearchField } from './infrastructure-filter-menu';
import { OpenLink, OverviewSection, SectionAction } from './infrastructure-overview-sections';
import { InfraList, InfraRow } from './infrastructure-row';
import { InfraTabActions } from './infrastructure-tab-actions';
import { IconButton } from './primitives/icon-button';
import { MenuRow } from './primitives/menu-row';
import { SegmentedControl } from './primitives/segmented-control';
import { StateView } from './primitives/state-view';
import {
  ecosystemIcon,
  ecosystemLabel,
  ecosystemPurpose,
  ecosystemStatus,
  ecosystemTitle,
  packageKey,
} from './runtime-package-labels';
import {
  RuntimeOperationRow,
  RuntimePackageHistoryRow,
  RuntimePackageRow,
} from './runtime-package-row';
import { ManagedPackagesRepair } from './managed-packages-repair';
import { plural, ph, t } from '@lingui/core/macro';

const { agent } = vocab;

const PACKAGES_ROUTE = '/infrastructure/packages';

type EcosystemFilter = 'all' | RuntimeEcosystem;

/** Removed defaults first, then what was added, then what ships; each by name. */
function packageOrder(prepared: boolean) {
  const rank = (item: RuntimePackage) =>
    item.state === 'missing' && prepared ? 0 : item.origin === 'default' ? 2 : 1;
  return (a: RuntimePackage, b: RuntimePackage) =>
    rank(a) - rank(b) || a.name.localeCompare(b.name);
}

/**
 * The ecosystems the service reports, then any its packages name that it did not. The
 * service reads an environment ready once its interpreter is back, while a repair is
 * still putting its packages in; until that repair ends it reads as preparing.
 */
function ecosystemsOf(
  ecosystems: readonly RuntimeEcosystemState[],
  packages: readonly RuntimePackage[],
  running: readonly InfrastructureOperation[] = [],
): RuntimeEcosystemState[] {
  const listed = ecosystems.map((ecosystem) =>
    ecosystem.state === 'ready' &&
    running.some(
      (operation) =>
        operation.action === 'repair' && operation.title_params?.ecosystem === ecosystem.id,
    )
      ? { ...ecosystem, state: 'preparing' as const }
      : ecosystem,
  );
  for (const item of packages) {
    if (!listed.some((ecosystem) => ecosystem.id === item.ecosystem)) {
      listed.push({ id: item.ecosystem, state: 'ready', location: '' });
    }
  }
  return listed;
}

/**
 * The environment to offer Repair for: one the service says needs repair, or one whose
 * preparation failed. The service decides the state; the client only reads it.
 */
function repairableEcosystem(ecosystem: RuntimeEcosystemState): RuntimeEcosystem | undefined {
  if (ecosystem.state !== 'needs_repair' && ecosystem.state !== 'failed') return undefined;
  // Managed Node lives inside the Python environment, so repairing Python brings npm back.
  if (ecosystem.reason === NPM_DEPENDS_ON_PYTHON) return 'python';
  return ecosystem.id === 'python' || ecosystem.id === 'npm' || ecosystem.id === 'browser'
    ? ecosystem.id
    : undefined;
}

/** An ecosystem's contents in words; before it is prepared, what will ship in it. */
function countWords(ecosystem: RuntimeEcosystemState, items: readonly RuntimePackage[]) {
  if (ecosystem.state === 'needs_repair') {
    if (ecosystem.reason === NPM_DEPENDS_ON_PYTHON)
      return t`npm packages need the Python environment. Repairing Python fixes both.`;
    if (ecosystem.reason === NPM_MISSING)
      return t`Node.js and npm are missing. Repair puts them back.`;
    return t`Its environment is missing. Repair rebuilds it.`;
  }
  if (ecosystem.state === 'missing') {
    const shipped = items.filter((item) => item.origin === 'default').length;
    return shipped
      ? plural(shipped, {
          one: 'Not set up yet, # package ships with it',
          other: 'Not set up yet, # packages ship with it',
        })
      : t`Not set up yet`;
  }
  const installed = items.filter((item) => item.state !== 'missing');
  if (ecosystem.state === 'preparing' && !installed.length) return t`Setting up its packages…`;
  const added = installed.filter((item) => item.origin === 'agent' || item.origin === 'person');
  const removed = ecosystem.state === 'preparing' ? 0 : items.length - installed.length;
  return [
    plural(installed.length, { one: '# package', other: '# packages' }),
    added.length ? plural(added.length, { one: '# added', other: '# added' }) : undefined,
    removed ? plural(removed, { one: '# removed', other: '# removed' }) : undefined,
  ]
    .filter(Boolean)
    .join(', ');
}

/** What the agent says when it predates runtime packages. */
function Unsupported() {
  return (
    <StateView
      detail={t`Update ${agent} to see, add and remove the packages its tools use.`}
      icon={PackageIcon}
      kind="unavailable"
      size="row"
      title={t`This ${agent} does not list its runtime packages`}
      wrapDetail
    />
  );
}

/**
 * Infrastructure › Packages: everything CLIO's own runtime has installed, by
 * ecosystem, with install, remove and restore, and the history of who changed
 * what. The service reads the real state; only provenance is stored.
 */
export function InfrastructureRuntimePackages() {
  const [params, setParams] = useSearchParams();
  const state = useRuntimePackages();
  const { packages, historyEntries, history } = state;
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const requested = params.get('ecosystem');
  const [filter, setFilter] = useState<EcosystemFilter>(
    requested === 'python' || requested === 'npm' || requested === 'browser' ? requested : 'all',
  );
  const installOpen = params.get('install') === '1';
  const openPackage = params.get('package');
  const setInstallOpen = (open: boolean) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (open) next.set('install', '1');
        else next.delete('install');
        return next;
      },
      { replace: true },
    );
  const data = packages.data;
  const running = data?.running ?? [];
  const busy = state.busy;
  const ecosystems = ecosystemsOf(data?.ecosystems ?? [], data?.packages ?? [], data?.running);
  const needle = query.trim().toLocaleLowerCase();
  const byEcosystem = useMemo(() => {
    const groups = new Map<string, RuntimePackage[]>();
    for (const item of data?.packages ?? []) {
      const list = groups.get(item.ecosystem) ?? [];
      list.push(item);
      groups.set(item.ecosystem, list);
    }
    for (const [id, list] of groups) {
      const prepared =
        data?.ecosystems.find((ecosystem) => ecosystem.id === id)?.state !== 'missing';
      list.sort(packageOrder(prepared));
    }
    return groups;
  }, [data]);
  const visible = (id: string) =>
    (byEcosystem.get(id) ?? []).filter(
      (item) =>
        !needle ||
        item.name.toLocaleLowerCase().includes(needle) ||
        item.display_name?.toLocaleLowerCase().includes(needle) ||
        (item.summary ?? '').toLocaleLowerCase().includes(needle),
    );
  const shown = ecosystems.filter((ecosystem) => filter === 'all' || ecosystem.id === filter);
  const startInstall = () => {
    state.install.reset();
    setInstallOpen(true);
  };
  return (
    <>
      <InfraTabActions
        fold={{
          label: t`More package actions`,
          verb: (
            <Button disabled={state.unsupported} onClick={startInstall} size="sm">
              <AddIcon /> {t`Install a package`}
            </Button>
          ),
          menu: (
            <DropdownMenuItem disabled={state.unsupported} onSelect={startInstall}>
              <MenuRow icon={<AddIcon />} label={t`Install a package`} />
            </DropdownMenuItem>
          ),
        }}
      >
        {data?.packages.length ? (
          <InfraFilterMenu
            label={t`Package source`}
            onValueChange={setFilter}
            options={[
              { value: 'all', label: t`All`, count: data.packages.length },
              ...ecosystems.map((ecosystem) => ({
                value: ecosystem.id as EcosystemFilter,
                label: ecosystemLabel(ecosystem.id),
                count: byEcosystem.get(ecosystem.id)?.length ?? 0,
              })),
            ]}
            value={filter}
          />
        ) : null}
        {searchOpen || query ? (
          <InfraSearchField
            autoFocus={searchOpen}
            className="w-[180px]"
            label={t`Search packages`}
            onEscape={() => setSearchOpen(false)}
            onValueChange={setQuery}
            placeholder={t`Search packages`}
            value={query}
          />
        ) : (
          <IconButton
            disabled={!data?.packages.length}
            icon={<SearchIcon />}
            label={t`Search packages`}
            onClick={() => setSearchOpen(true)}
          />
        )}
      </InfraTabActions>
      {state.unsupported ? (
        <Unsupported />
      ) : packages.isPending ? (
        <StateView kind="loading" size="row" title={t`Reading runtime packages…`} />
      ) : packages.error && !data ? (
        <StateView
          action={{ label: t`Retry`, onClick: () => void packages.refetch() }}
          detail={packages.error.message}
          kind="error"
          size="row"
          title={t`Runtime packages could not load`}
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-5">
          {state.install.error ? (
            <StateView kind="error" size="row" title={state.install.error.message} />
          ) : null}
          {state.restore.error ? (
            <StateView kind="error" size="row" title={state.restore.error.message} />
          ) : null}
          {running.length ? (
            <InfraList heading={t`In progress`} meta={72} status={110}>
              {running.map((operation) => (
                <RuntimeOperationRow key={operation.id} operation={operation} />
              ))}
            </InfraList>
          ) : null}
          {state.finished.length ? (
            <InfraList
              headingAction={
                <Button onClick={state.dismissFinished} size="sm" type="button" variant="ghost">
                  {t`Dismiss`}
                </Button>
              }
              heading={t`Just finished`}
              meta={72}
              status={110}
            >
              {state.finished.map((entry) => (
                <RuntimePackageHistoryRow
                  defaultOpen={entry.outcome === 'failed'}
                  entry={entry}
                  key={entry.id}
                />
              ))}
            </InfraList>
          ) : null}
          {!ecosystems.length ? (
            <StateView
              action={{ label: t`Install a package`, onClick: startInstall }}
              detail={t`${agent} prepares its runtime on first use. Packages appear here once it has.`}
              icon={PackageIcon}
              kind="empty"
              size="row"
              title={t`No runtime packages yet`}
              wrapDetail
            />
          ) : null}
          {shown.map((ecosystem) => {
            const items = visible(ecosystem.id);
            const all = byEcosystem.get(ecosystem.id) ?? [];
            return (
              <section className="flex min-w-0 flex-col" key={ecosystem.id}>
                <InfraList
                  heading={ecosystemLabel(ecosystem.id)}
                  headingAction={
                    ecosystem.size_bytes !== undefined ? (
                      <span className="text-meta text-muted-foreground">
                        {formatBytes(ecosystem.size_bytes)}
                      </span>
                    ) : undefined
                  }
                  hover={52}
                  meta={72}
                  status={130}
                >
                  <EcosystemRow ecosystem={ecosystem} items={all} state={state} />
                  {items.map((item) => (
                    <RuntimePackageRow
                      busy={busy}
                      defaultOpen={openPackage === packageKey(item.ecosystem, item.name)}
                      history={historyEntries}
                      item={item}
                      key={item.id}
                      state={state}
                    />
                  ))}
                </InfraList>
                {needle && all.length && !items.length ? (
                  <StateView
                    action={{ label: t`Clear search`, onClick: () => setQuery('') }}
                    kind="empty"
                    size="row"
                    title={t`No ${ph({ place: ecosystemLabel(ecosystem.id) })} match “${ph({ query })}”`}
                  />
                ) : null}
              </section>
            );
          })}
          <section className="flex min-w-0 flex-col">
            <InfraList heading={t`History`} meta={72} status={130}>
              {historyEntries.map((entry) => (
                <RuntimePackageHistoryRow entry={entry} key={entry.id} />
              ))}
            </InfraList>
            {history.isPending ? (
              <StateView kind="loading" size="row" title={t`Reading history…`} />
            ) : history.error ? (
              <StateView
                action={{ label: t`Retry`, onClick: () => void history.refetch() }}
                detail={history.error.message}
                kind="error"
                size="row"
                title={t`History could not load`}
              />
            ) : !historyEntries.length ? (
              <StateView
                detail={t`Installs and removals by you or ${agent} appear here, with who made them and when.`}
                kind="empty"
                size="row"
                title={t`No changes yet`}
                wrapDetail
              />
            ) : history.hasNextPage ? (
              <div className="flex pt-1">
                <Button
                  disabled={history.isFetchingNextPage}
                  onClick={() => void history.fetchNextPage()}
                  size="compact"
                  variant="ghost"
                >
                  {history.isFetchingNextPage ? t`Loading…` : t`Show older changes`}
                </Button>
              </div>
            ) : null}
          </section>
        </div>
      )}
      <InstallPackageDialog
        onOpenChange={setInstallOpen}
        open={installOpen}
        preset={filter === 'npm' ? 'npm' : 'python'}
        state={state}
      />
    </>
  );
}

/**
 * The ecosystem itself: its tool, where it lives and its state. A browser that
 * is not installed offers to install it.
 */
function EcosystemRow({
  ecosystem,
  items,
  state,
}: {
  ecosystem: RuntimeEcosystemState;
  items: readonly RuntimePackage[];
  state: RuntimePackagesState;
}) {
  const [expanded, setExpanded] = useState(false);
  const browserMissing =
    ecosystem.id === 'browser' && !items.some((item) => item.state === 'installed');
  const installBrowser = () => state.install.mutate({ ecosystem: 'browser', name: 'chromium' });
  const repair = repairableEcosystem(ecosystem);
  return (
    <InfraRow
      className="cursor-pointer"
      description={
        ecosystem.error ||
        (ecosystem.state === 'needs_repair'
          ? ecosystem.reason === NPM_DEPENDS_ON_PYTHON
            ? t`${ph({ purpose: ecosystemPurpose(ecosystem.id) })} They run on the Node.js inside the Python environment, which is missing; repairing Python fixes both.`
            : ecosystem.reason === NPM_MISSING
              ? t`${ph({ purpose: ecosystemPurpose(ecosystem.id) })} Node.js and npm are missing; Repair puts them back with their packages.`
              : t`${ph({ purpose: ecosystemPurpose(ecosystem.id) })} It is missing; Repair rebuilds it with its packages.`
          : ecosystem.state === 'missing' && ecosystem.id !== 'browser'
            ? t`${ph({ purpose: ecosystemPurpose(ecosystem.id) })} It is prepared the first time a tool needs it or you install a package.`
            : ecosystemPurpose(ecosystem.id))
      }
      details={
        expanded || browserMissing || ecosystem.error || repair ? (
          <>
            {repair ? (
              <ManagedPackagesRepair
                ecosystem={repair}
                label={repair === ecosystem.id ? undefined : t`Repair Python`}
              />
            ) : null}
            {ecosystem.location ? (
              <p className="font-mono text-meta break-all text-muted-foreground">
                {ecosystem.location}
              </p>
            ) : null}
            {ecosystem.tool_version ? (
              <p className="text-meta text-muted-foreground">{ecosystem.tool_version}</p>
            ) : null}
            {browserMissing ? (
              <div className="flex">
                <Button
                  disabled={state.busy}
                  onClick={installBrowser}
                  size="compact"
                  variant="outline"
                >
                  {t`Install Chromium`}
                </Button>
              </div>
            ) : null}
          </>
        ) : undefined
      }
      icon={ecosystemIcon(ecosystem.id)}
      meta={ecosystem.id === 'browser' ? undefined : String(items.length)}
      onClick={() => setExpanded((open) => !open)}
      status={ecosystemStatus(
        browserMissing && ecosystem.state === 'ready' ? 'missing' : ecosystem.state,
        ecosystem.id,
      )}
      title={ecosystemTitle(ecosystem.id)}
    />
  );
}

/** Add a Python or npm package by name, with an optional version. */
function InstallPackageDialog({
  open,
  onOpenChange,
  preset,
  state,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preset: RuntimeEcosystem;
  state: RuntimePackagesState;
}) {
  const [ecosystem, setEcosystem] = useState<RuntimeEcosystem>(preset);
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const pending = state.install.isPending;
  const submit = () => {
    if (!name.trim()) return;
    state.install.mutate(
      { ecosystem, name: name.trim(), version: version.trim() || undefined },
      {
        onSuccess: () => {
          setName('');
          setVersion('');
          onOpenChange(false);
        },
      },
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t`Install a package`}</DialogTitle>
          <DialogDescription>
            {t`It goes into ${agent}'s own runtime, where its tools can use it, and stays through updates. You can remove it here.`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel>{t`Kind`}</FieldLabel>
              <SegmentedControl
                label={t`Kind`}
                onValueChange={setEcosystem}
                options={INSTALLABLE_ECOSYSTEMS.map((id) => ({
                  value: id,
                  label: ecosystemLabel(id),
                }))}
                value={ecosystem}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Field>
                <FieldLabel htmlFor="runtime-package-name">{t`Name`}</FieldLabel>
                <Input
                  autoComplete="off"
                  autoFocus
                  id="runtime-package-name"
                  onChange={(event) => setName(event.target.value)}
                  placeholder={ecosystem === 'npm' ? 'is-number' : 'six'}
                  spellCheck={false}
                  value={name}
                />
                <FieldDescription>
                  {ecosystem === 'npm'
                    ? t`The name on the npm registry.`
                    : t`The name on the Python Package Index.`}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="runtime-package-version">{t`Version`}</FieldLabel>
                <Input
                  autoComplete="off"
                  id="runtime-package-version"
                  onChange={(event) => setVersion(event.target.value)}
                  placeholder={t`Latest`}
                  spellCheck={false}
                  value={version}
                />
              </Field>
            </div>
          </FieldGroup>
          {state.install.error ? (
            <p className="text-sm whitespace-pre-wrap text-destructive" role="alert">
              {state.install.error.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              disabled={pending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="ghost"
            >
              {t`Cancel`}
            </Button>
            <Button disabled={!name.trim() || pending} type="submit">
              {pending ? t`Installing…` : t`Install`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Overview: what CLIO's runtime has, one row per ecosystem, then the newest
 * changes, each a click from its full record on the Packages tab.
 */
export function OverviewRuntimePackages() {
  const navigate = useNavigate();
  const state = useRuntimePackages();
  const { packages, historyEntries } = state;
  const data = packages.data;
  const ecosystems = ecosystemsOf(data?.ecosystems ?? [], data?.packages ?? [], data?.running);
  const recent = historyEntries.filter((entry) => entry.actor.kind !== 'default').slice(0, 3);
  const install = `${PACKAGES_ROUTE}?install=1`;
  return (
    <OverviewSection
      action={
        state.unsupported ? undefined : (
          <SectionAction icon={<AddIcon />} label={t`Install a package`} to={install} />
        )
      }
      slot="runtime-packages"
      title={t`Runtime packages`}
    >
      {state.unsupported ? (
        <Unsupported />
      ) : packages.isPending ? (
        <StateView kind="loading" size="row" title={t`Reading runtime packages…`} />
      ) : packages.error && !data ? (
        <StateView
          action={{ label: t`Retry`, onClick: () => void packages.refetch() }}
          detail={packages.error.message}
          kind="error"
          size="row"
          title={t`Runtime packages could not load`}
        />
      ) : !ecosystems.length ? (
        <StateView
          action={{ label: t`Install a package`, onClick: () => navigate(install) }}
          detail={t`${agent} prepares its runtime on first use. Packages appear here once it has.`}
          icon={PackageIcon}
          kind="empty"
          size="row"
          title={t`No runtime packages yet`}
          wrapDetail
        />
      ) : (
        <InfraList label={t`Runtime packages`} meta={72} status={130}>
          {data?.running.map((operation) => (
            <RuntimeOperationRow key={operation.id} operation={operation} />
          ))}
          {ecosystems.map((ecosystem) => {
            const items = (data?.packages ?? []).filter((item) => item.ecosystem === ecosystem.id);
            const browser = ecosystem.id === 'browser';
            const chromium = items.find((item) => item.state === 'installed');
            const missing = browser && !chromium;
            const repair =
              ecosystem.reason === NPM_DEPENDS_ON_PYTHON
                ? undefined
                : repairableEcosystem(ecosystem);
            const to = `${PACKAGES_ROUTE}?ecosystem=${encodeURIComponent(ecosystem.id)}`;
            return (
              <InfraRow
                className="cursor-pointer"
                description={
                  ecosystem.error ||
                  (browser
                    ? chromium
                      ? [t`Chromium`, chromium.version].filter(Boolean).join(' ')
                      : t`The browser tools need it.`
                    : countWords(ecosystem, items))
                }
                details={
                  repair ? (
                    <ManagedPackagesRepair ecosystem={repair} />
                  ) : missing ? (
                    <div className="flex">
                      <Button
                        onClick={(event) => {
                          event.stopPropagation();
                          state.install.mutate({ ecosystem: 'browser', name: 'chromium' });
                        }}
                        disabled={state.busy}
                        size="compact"
                        variant="outline"
                      >
                        {t`Install Chromium`}
                      </Button>
                    </div>
                  ) : undefined
                }
                icon={ecosystemIcon(ecosystem.id)}
                key={ecosystem.id}
                meta={
                  ecosystem.size_bytes !== undefined ? formatBytes(ecosystem.size_bytes) : undefined
                }
                onClick={() => navigate(to)}
                primaryAction={
                  <OpenLink
                    label={t`Open ${ph({ place: ecosystemLabel(ecosystem.id) })}`}
                    to={to}
                  />
                }
                status={ecosystemStatus(
                  missing && ecosystem.state === 'ready' ? 'missing' : ecosystem.state,
                  ecosystem.id,
                )}
                title={ecosystemLabel(ecosystem.id)}
              />
            );
          })}
          {recent.map((entry) => (
            <RuntimePackageHistoryRow entry={entry} key={entry.id} />
          ))}
        </InfraList>
      )}
    </OverviewSection>
  );
}
