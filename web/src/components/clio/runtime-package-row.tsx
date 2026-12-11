import type {
  InfrastructureOperation,
  RuntimePackage,
  RuntimePackageHistoryEntry,
} from '@clio/core/v3';
import { runtimePackageImpact } from '@clio/core/v3';
import {
  ArchiveRestoreIcon,
  ClockIcon,
  FolderIcon,
  HardDriveIcon,
  HistoryIcon,
  LinkIcon,
  PackageMinusIcon,
  PackagePlusIcon,
  TagIcon,
  TriangleAlertIcon,
  WrenchIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { RuntimePackagesState } from '@/hooks/use-runtime-packages';
import { vocab } from '@/lib/brand-vocabulary';
import { formatBytes } from '@/lib/format';
import { operationProgressText } from '@/lib/infrastructure-operation-text';
import { NPM_DEPENDS_ON_PYTHON } from '@/lib/managed-packages-preparation';
import { DeleteIcon, InfoIcon } from '@/lib/icon-vocabulary';
import { formatDateTime, formatList } from '@/lib/locale-format';
import { InfraRow } from './infrastructure-row';
import { InfraRowMenu } from './infrastructure-row-menu';
import { IconButton } from './primitives/icon-button';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from './primitives/state-view';
import {
  actionWord,
  actorIcon,
  actorText,
  ecosystemIcon,
  ecosystemLabel,
  ecosystemTitle,
  failedWord,
  operationWord,
  packageImpact,
  packageInstalledAs,
  packageStatus,
  packageTitle,
  requestedNote,
  requesterText,
  versionAndActor,
} from './runtime-package-labels';
import { ClioRelativeTime } from './relative-time';
import { TechnicalDetails } from './technical-details';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

function timeValue(at: string | undefined, label: string): ReactNode {
  if (!at) return t`Not recorded`;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      <span>{formatDateTime(at)}</span>
      <ClioRelativeTime
        className="text-meta text-muted-foreground"
        compact
        label={label}
        timestamp={at}
      />
    </span>
  );
}

/** Every recorded fact of one package. */
function packageFacts(item: RuntimePackage): KeyValueItem[] {
  return [
    {
      label: t`Version`,
      icon: <TagIcon />,
      value: item.version ?? t`Not installed`,
      mono: Boolean(item.version),
    },
    ...(item.state === 'missing'
      ? []
      : [
          {
            label: t`Size`,
            icon: <HardDriveIcon />,
            value: item.size_bytes !== undefined ? formatBytes(item.size_bytes) : t`Not measured`,
          },
        ]),
    ...(packageInstalledAs(item)
      ? [
          {
            label: t`Installed as`,
            icon: <TagIcon />,
            value: packageInstalledAs(item),
            mono: true,
          },
        ]
      : []),
    {
      label: t`Location`,
      icon: <FolderIcon />,
      value: item.location || t`Not reported`,
      mono: true,
      wrap: true,
    },
    {
      label: t`Added`,
      icon: actorIcon(item.installed_by),
      value: actorText(
        item.installed_by ?? (item.origin === 'default' ? { kind: 'default' } : undefined),
      ),
      wrap: true,
    },
    { label: t`When`, icon: <ClockIcon />, value: timeValue(item.installed_at, t`Added`) },
    ...(item.requested_by.length
      ? [
          {
            label: t`Also requested by`,
            icon: actorIcon(item.requested_by[0]),
            value: formatList(item.requested_by.map(requesterText), { and: true }),
            wrap: true,
          },
        ]
      : []),
    ...(item.installed_by?.session_id
      ? [
          {
            label: t`Conversation`,
            icon: <LinkIcon />,
            value: item.installed_by.session_id,
            mono: true,
          },
        ]
      : []),
    ...(item.summary
      ? [{ label: t`What it is`, icon: <InfoIcon />, value: item.summary, wrap: true }]
      : []),
    ...(item.required_by.length
      ? [
          {
            label: t`Needed by`,
            icon: <LinkIcon />,
            value: formatList(item.required_by, { and: true }),
            wrap: true,
          },
        ]
      : []),
    ...(item.impact || item.impact_key
      ? [
          {
            label: t`Without it`,
            icon: <TriangleAlertIcon />,
            value: packageImpact(item.impact_key, item.impact, packageTitle(item)),
            wrap: true,
          },
        ]
      : []),
  ];
}

/**
 * One installed (or removed default) package: name over its version, size,
 * where it came from; open it for its full record and its own history.
 */
export function RuntimePackageRow({
  item,
  history,
  state,
  busy,
  defaultOpen = false,
}: {
  item: RuntimePackage;
  history: readonly RuntimePackageHistoryEntry[];
  state: RuntimePackagesState;
  busy: boolean;
  defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const [removeOpen, setRemoveOpen] = useState(false);
  // A default in an environment CLIO has not prepared yet was never removed, one in
  // an environment that needs repair comes back with that repair, and one in an
  // environment being prepared is on its way in.
  const ecosystem = state.packages.data?.ecosystems.find(
    (candidate) => candidate.id === item.ecosystem,
  );
  // The service reads an environment ready once its interpreter is back, while the
  // repair is still putting the packages in.
  const repairing = state.packages.data?.running.some(
    (operation) =>
      operation.action === 'repair' && operation.title_params?.ecosystem === item.ecosystem,
  );
  const environment = repairing ? 'preparing' : (ecosystem?.state ?? 'ready');
  const missing = item.state === 'missing';
  const removed = missing && (environment === 'ready' || environment === 'failed');
  const canRestore = removed && item.restorable;
  const restore = () => state.restore.mutate({ ecosystem: item.ecosystem, name: item.name });
  const own = history.filter(
    (entry) => entry.ecosystem === item.ecosystem && entry.name === item.name,
  );
  const title = packageTitle(item);
  const description = !missing
    ? (requestedNote(item) ?? item.version)
    : removed
      ? t`Shipped with ${agent} and removed. Restore puts it back.`
      : environment === 'needs_repair'
        ? ecosystem?.reason === NPM_DEPENDS_ON_PYTHON
          ? t`It needs the Python environment, which is missing. Repairing Python puts it back.`
          : t`Its environment is missing. Repairing the environment puts it back.`
        : environment === 'preparing'
          ? t`It is installed while its environment is prepared.`
          : t`Ships with ${agent}. It is installed when this environment is first prepared.`;
  return (
    <>
      <InfraRow
        actions={
          <InfraRowMenu
            actions={[
              {
                icon: <InfoIcon />,
                label: expanded ? t`Hide details` : t`Show details`,
                expanded,
                onSelect: () => setExpanded((open) => !open),
              },
              // Restore is the row's primary action, so the menu does not repeat it.
              ...(missing
                ? []
                : [
                    {
                      icon: <DeleteIcon />,
                      label: t`Remove`,
                      disabled: busy || !item.removable,
                      onSelect: () => {
                        state.uninstall.reset();
                        setRemoveOpen(true);
                      },
                    },
                  ]),
            ]}
            label={t`More for ${ph({ name: title })}`}
          />
        }
        className="cursor-pointer"
        description={description}
        details={
          expanded ? (
            <>
              <KeyValueGrid items={packageFacts(item)} />
              {canRestore ? (
                <div className="flex">
                  <Button disabled={busy} onClick={restore} size="compact" variant="outline">
                    <ArchiveRestoreIcon aria-hidden="true" />
                    {t`Restore ${ph({ name: title })}`}
                  </Button>
                </div>
              ) : null}
              {own.length ? (
                <ol
                  aria-label={t`History of ${ph({ name: title })}`}
                  className="flex flex-col gap-0.5 text-meta"
                >
                  {own.map((entry) => (
                    <li
                      className="flex min-w-0 flex-wrap gap-x-1.5 text-muted-foreground"
                      key={entry.id}
                    >
                      <span className="text-foreground">
                        {entry.outcome === 'failed'
                          ? failedWord(entry.action)
                          : actionWord(entry.action)}
                        {entry.version ? ` ${entry.version}` : ''}
                      </span>
                      <span>{actorText(entry.actor)}</span>
                      <span>{formatDateTime(entry.at)}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
              <TechnicalDetails className="text-meta" title={t`Technical details`}>
                <pre className="clio-scrollbar mt-1 max-h-60 overflow-auto font-mono text-caption whitespace-pre text-muted-foreground">
                  {JSON.stringify(item, null, 2)}
                </pre>
              </TechnicalDetails>
            </>
          ) : undefined
        }
        icon={ecosystemIcon(item.ecosystem)}
        meta={!missing && item.size_bytes !== undefined ? formatBytes(item.size_bytes) : undefined}
        onClick={() => setExpanded((open) => !open)}
        primaryAction={
          canRestore ? (
            <span onClick={(event) => event.stopPropagation()}>
              <IconButton
                disabled={busy}
                icon={<ArchiveRestoreIcon />}
                label={t`Restore ${ph({ name: title })}`}
                onClick={restore}
                size="sm"
              />
            </span>
          ) : null
        }
        status={packageStatus(item, environment)}
        title={<span data-hint={packageInstalledAs(item) ?? title}>{title}</span>}
      />
      <RemovePackageDialog
        item={item}
        onOpenChange={setRemoveOpen}
        open={removeOpen}
        state={state}
      />
    </>
  );
}

/**
 * Removing a package says what stops working first when the service knows:
 * a default or a package others need. The person can still go ahead, and a
 * removed default can be put back.
 */
function RemovePackageDialog({
  item,
  open,
  onOpenChange,
  state,
}: {
  item: RuntimePackage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: RuntimePackagesState;
}) {
  const refused = runtimePackageImpact(state.uninstall.error);
  const impact = refused
    ? packageImpact(refused.impact_key, refused.impact, packageTitle(item))
    : packageImpact(item.impact_key, item.impact, packageTitle(item));
  const requiredBy = refused?.required_by.length ? refused.required_by : item.required_by;
  const warned = item.origin === 'default' || Boolean(impact) || requiredBy.length > 0;
  const pending = state.uninstall.isPending;
  const failure = state.uninstall.error && !refused ? state.uninstall.error.message : undefined;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t`Remove ${ph({ name: packageTitle(item) })}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {item.origin === 'default'
              ? t`It was shipped with ${agent}. You can put it back later with Restore.`
              : t`This removes it from ${agent}'s ${ph({ place: ecosystemLabel(item.ecosystem) })}. You can install it again.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {impact || requiredBy.length ? (
          <StateView
            detail={
              requiredBy.length
                ? t`Needed by ${ph({ packages: formatList(requiredBy, { and: true }) })}.`
                : undefined
            }
            kind="unavailable"
            size="row"
            title={impact ?? t`Other packages need it.`}
            wrapDetail
          />
        ) : null}
        <p className="font-mono text-xs break-all text-muted-foreground">{item.location}</p>
        {failure ? <StateView kind="error" size="row" title={failure} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t`Keep it`}</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              state.uninstall.mutate(
                { ecosystem: item.ecosystem, name: item.name, confirm: warned || Boolean(refused) },
                {
                  onSuccess: () => onOpenChange(false),
                },
              );
            }}
            variant="destructive"
          >
            {pending ? t`Removing…` : warned || refused ? t`Remove anyway` : t`Remove`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One change in the history: what, by whom and when; open it for the full entry. */
export function RuntimePackageHistoryRow({
  entry,
  defaultOpen = false,
}: {
  entry: RuntimePackageHistoryEntry;
  defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const failed = entry.outcome === 'failed';
  const version =
    entry.previous_version && entry.version && entry.previous_version !== entry.version
      ? `${entry.previous_version} → ${entry.version}`
      : entry.version;
  const facts: KeyValueItem[] = [
    { label: t`When`, icon: <ClockIcon />, value: timeValue(entry.at, t`When`) },
    { label: t`By`, icon: actorIcon(entry.actor), value: actorText(entry.actor), wrap: true },
    {
      label: t`Where`,
      icon: ecosystemIcon(entry.ecosystem),
      value: ecosystemLabel(entry.ecosystem),
    },
    ...(version ? [{ label: t`Version`, icon: <TagIcon />, value: version, mono: true }] : []),
    ...(entry.actor.session_id
      ? [{ label: t`Conversation`, icon: <LinkIcon />, value: entry.actor.session_id, mono: true }]
      : []),
    ...(entry.error
      ? [{ label: t`Error`, icon: <TriangleAlertIcon />, value: entry.error, wrap: true }]
      : []),
  ];
  return (
    <InfraRow
      className="cursor-pointer"
      description={version ? versionAndActor(version, entry.actor) : actorText(entry.actor)}
      details={
        expanded ? (
          <>
            <KeyValueGrid items={facts} />
            <TechnicalDetails className="text-meta" title={t`Technical details`}>
              <pre className="clio-scrollbar mt-1 max-h-60 overflow-auto font-mono text-caption whitespace-pre text-muted-foreground">
                {JSON.stringify(entry, null, 2)}
              </pre>
            </TechnicalDetails>
          </>
        ) : undefined
      }
      icon={
        entry.action === 'uninstall' ? (
          <PackageMinusIcon />
        ) : entry.action === 'restore' ? (
          <HistoryIcon />
        ) : entry.action === 'repair' ? (
          <WrenchIcon />
        ) : (
          <PackagePlusIcon />
        )
      }
      meta={
        <ClioRelativeTime
          className="text-meta text-muted-foreground"
          compact
          label={actionWord(entry.action)}
          timestamp={entry.at}
        />
      }
      onClick={() => setExpanded((open) => !open)}
      status={
        failed
          ? { tone: 'error', label: failedWord(entry.action) }
          : {
              tone: entry.action === 'uninstall' ? 'idle' : 'success',
              label: actionWord(entry.action),
            }
      }
      // A repair is recorded under its ecosystem's id; it reads as that environment.
      title={entry.action === 'repair' ? ecosystemTitle(entry.ecosystem) : entry.name}
    />
  );
}

/** A running install, removal or restore, with the service's own progress line. */
export function RuntimeOperationRow({ operation }: { operation: InfrastructureOperation }) {
  const line = operation.logs.trimEnd().split('\n').at(-1);
  return (
    <InfraRow
      description={line || undefined}
      icon={
        operation.action === 'uninstall' ? (
          <PackageMinusIcon />
        ) : operation.action === 'repair' ? (
          <WrenchIcon />
        ) : (
          <PackagePlusIcon />
        )
      }
      meta={
        <ClioRelativeTime
          className="text-meta text-muted-foreground"
          compact
          label={t`Started`}
          timestamp={operation.started_at ?? operation.created_at}
        />
      }
      status={{ tone: 'running', label: operationWord(operation) }}
      title={operationProgressText(operation) || operationWord(operation)}
    />
  );
}
