import { brand } from '@brand';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  LaptopIcon,
  SearchIcon,
  ServerIcon,
} from 'lucide-react';
import { AddIcon, DeleteIcon, EditIcon, HelpIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Popover, PopoverContent } from '@clio/view-kit/react/popover';
import type { ClioMenuRequest } from '@/lib/clio-menu-request';
import { useSwitchConnection } from '@/hooks/use-switch-connection';
import { useSystemVersionStatus } from '@/hooks/use-system-version-status';
import { copyText } from '@clio/view-kit/react/clipboard';
import { createRepository, safeConnectionRemovalError } from '@/lib/connection';
import { queryKeys } from '@/lib/query-keys';
import { displayReleaseVersion } from '@/lib/release-version';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { MenuKeyHints } from '@clio/view-kit/react/menu-key-hints';
import { MachineAddComputeView, MachineComputeSection } from './machine-compute';
import { MachineConnectView } from './machine-connect-view';
import { machineIdentity, machineIdentityKey } from './machine-identity';
import { MachineStatusWord } from './machine-status';
import {
  MachineFact,
  MachineMenuRow,
  MachineSectionLabel,
  MachineViewHeader,
  MACHINE_VIEW_BODY,
} from './machine-panel-parts';
import { MachineReportView } from './machine-report-view';
import { useMachines, useSwitchToMachine, type MachineEntry } from './use-machines';
import { plural, ph, t } from '@lingui/core/macro';

type View =
  | { kind: 'list' }
  | { kind: 'details'; machineId: string }
  | { kind: 'report'; machineId: string; from: 'list' | 'details' }
  | { kind: 'connect' }
  | { kind: 'compute'; machineId: string }
  | { kind: 'rename'; machineId: string };

/** Overlays opened from inside the popover (the SSH computer dialog, a select, a toast). */
const KEEPS_OPEN =
  '[role=dialog],[role=alertdialog],[data-slot=select-content],[data-radix-popper-content-wrapper],[data-sonner-toaster]';

function insideOwnOverlay(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(KEEPS_OPEN));
}

/**
 * The machines popover: Connect a machine, Your machines with where each one
 * lives, its agent and its state, and each machine's details, report and
 * compute. `children` is its trigger or anchor.
 */
export function MachinesPopover({
  open,
  onOpenChange,
  request,
  requestKey = 0,
  children,
  align = 'start',
  side,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Which view a request opened it on. */
  request?: ClioMenuRequest;
  /** Changes with each request, so a request to an open menu starts on its view. */
  requestKey?: number;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const busyRef = useRef(false);
  const escapeRef = useRef<(() => boolean) | undefined>(undefined);
  const setOpen = (next: boolean) => {
    // A connection in progress is stopped with Stop, never by dismissing.
    if (!next && busyRef.current) return;
    onOpenChange(next);
  };
  return (
    <Popover onOpenChange={setOpen} open={open}>
      {children}
      <PopoverContent
        align={align}
        aria-label={t`Machines`}
        className="max-h-(--radix-popover-content-available-height) w-[340px] max-w-[calc(100vw-16px)] gap-0 overflow-hidden p-0"
        collisionPadding={8}
        data-slot="machines-popover"
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={(event) => {
          if (escapeRef.current?.()) event.preventDefault();
        }}
        onFocusOutside={(event) => {
          if (insideOwnOverlay(event.target)) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (insideOwnOverlay(event.target)) event.preventDefault();
        }}
        side={side}
        sideOffset={8}
      >
        <MachinesViews
          busyRef={busyRef}
          escapeRef={escapeRef}
          key={requestKey}
          onClose={() => onOpenChange(false)}
          request={request}
        />
      </PopoverContent>
    </Popover>
  );
}

function MachinesViews({
  request,
  onClose,
  busyRef,
  escapeRef,
}: {
  request?: ClioMenuRequest;
  onClose: () => void;
  busyRef: RefObject<boolean>;
  escapeRef: RefObject<(() => boolean) | undefined>;
}) {
  const [view, setView] = useState<View>(() =>
    request?.view === 'connect' ? { kind: 'connect' } : { kind: 'list' },
  );
  const { machines, current } = useMachines();
  const switchToMachine = useSwitchToMachine();
  const find = (machineId: string) =>
    machines.find((machine) => machineIdentityKey(machine) === machineId);
  const back = useCallback((): boolean => {
    let handled = false;
    setView((now) => {
      if (now.kind === 'list') return now;
      handled = true;
      if (now.kind === 'report' && now.from === 'details')
        return { kind: 'details', machineId: now.machineId };
      if (now.kind === 'compute' || now.kind === 'rename')
        return { kind: 'details', machineId: now.machineId };
      return { kind: 'list' };
    });
    return handled;
  }, []);
  useEffect(() => {
    escapeRef.current = () => (view.kind === 'list' ? false : back());
  }, [back, escapeRef, view.kind]);
  const onBusyChange = useCallback(
    (next: boolean) => {
      busyRef.current = next;
    },
    [busyRef],
  );

  const switchTo = (machine: MachineEntry) => {
    onClose();
    switchToMachine(machine);
  };

  const list = (
    <MachineList
      machines={machines}
      onConnect={() => setView({ kind: 'connect' })}
      onDetails={(machineId) => setView({ kind: 'details', machineId })}
      onReport={() =>
        setView({ kind: 'report', machineId: machineIdentityKey(current), from: 'list' })
      }
      onSwitch={switchTo}
    />
  );
  const selected = 'machineId' in view ? find(view.machineId) : undefined;
  if (view.kind !== 'list' && view.kind !== 'connect' && !selected) {
    // The machine was removed while its view was open.
    return list;
  }
  switch (view.kind) {
    case 'connect':
      return (
        <MachineConnectView
          knownServices={machines.map((machine) => machine.connection)}
          onBack={() => setView({ kind: 'list' })}
          onBusyChange={onBusyChange}
          onConnected={(connection) => {
            busyRef.current = false;
            onClose();
            // The new machine is not in the list yet, so its name comes from the connection.
            toast(t`Now on ${ph({ where: machineIdentity(connection).where })}`);
          }}
          request={request}
        />
      );
    case 'details':
      return (
        <MachineDetails
          key={view.machineId}
          machine={selected!}
          onAddCompute={() => setView({ kind: 'compute', machineId: view.machineId })}
          onBack={() => setView({ kind: 'list' })}
          onClose={onClose}
          onRemoved={() => setView({ kind: 'list' })}
          onRename={() => setView({ kind: 'rename', machineId: view.machineId })}
          onReport={() => setView({ kind: 'report', machineId: view.machineId, from: 'details' })}
          onSwitch={() => switchTo(selected!)}
        />
      );
    case 'report':
      return (
        <MachineReportView
          connection={selected!.connection}
          current={selected!.current}
          key={view.machineId}
          onBack={back}
        />
      );
    case 'compute':
      return (
        <MachineAddComputeView
          key={view.machineId}
          machine={selected!}
          onBack={back}
          onClose={onClose}
        />
      );
    case 'rename':
      return <MachineRename key={view.machineId} machine={selected!} onBack={back} />;
    default:
      return list;
  }
}

function matches(machine: MachineEntry, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const { where, agent, address } = machine.identity;
  return [where, agent, address].some((text) => text.toLocaleLowerCase().includes(needle));
}

const SEARCH_THRESHOLD = 4;

function MachineList({
  machines,
  onConnect,
  onDetails,
  onReport,
  onSwitch,
}: {
  machines: readonly MachineEntry[];
  onConnect: () => void;
  onDetails: (machineId: string) => void;
  onReport: () => void;
  onSwitch: (machine: MachineEntry) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const showSearch = machines.length >= SEARCH_THRESHOLD;
  const shown = useMemo(
    () => (showSearch ? machines.filter((machine) => matches(machine, query)) : machines),
    [machines, query, showSearch],
  );
  const index = Math.min(active, Math.max(shown.length - 1, 0));
  const activeMachine = shown[index];
  const handleNavigationKey = (event: KeyboardEvent<HTMLElement>, allowRightArrow: boolean) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!shown.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index + step + shown.length) % shown.length);
    } else if (event.key === 'Enter' && activeMachine) {
      event.preventDefault();
      onSwitch(activeMachine);
    } else if (event.key === 'ArrowRight' && activeMachine && allowRightArrow) {
      event.preventDefault();
      onDetails(machineIdentityKey(activeMachine));
    } else if (event.key === 'Escape' && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
    }
  };
  return (
    <>
      {showSearch ? (
        <div className="border-b border-border p-1.5">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-activedescendant={activeMachine ? `${listId}-${index}` : undefined}
              aria-controls={listId}
              aria-expanded="true"
              aria-label={t`Search machines`}
              autoFocus
              className="h-8 pr-11 pl-8 text-menu"
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) =>
                handleNavigationKey(
                  event,
                  event.currentTarget.selectionStart === event.currentTarget.value.length,
                )
              }
              placeholder={t`Search machines`}
              role="combobox"
              value={query}
            />
            <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-[4px] border border-border px-1 text-[0.65625rem] leading-4 text-muted-foreground">
              {/* i18n-ignore: a key name, the same in every language */}
              Esc
            </kbd>
          </div>
        </div>
      ) : null}
      <div className={cn(MACHINE_VIEW_BODY, 'max-h-[min(360px,calc(100dvh-220px))] py-1')}>
        <MachineSectionLabel>{t`Your machines`}</MachineSectionLabel>
        <div
          aria-activedescendant={!showSearch && activeMachine ? `${listId}-${index}` : undefined}
          aria-label={t`Your machines`}
          className="flex flex-col gap-px px-1.5 outline-none"
          id={listId}
          onKeyDown={!showSearch ? (event) => handleNavigationKey(event, true) : undefined}
          role="listbox"
          tabIndex={showSearch ? undefined : 0}
        >
          {shown.map((machine, position) => {
            const machineId = machineIdentityKey(machine);
            return (
              <MachineRow
                active={position === index}
                id={`${listId}-${position}`}
                key={machineId}
                machine={machine}
                onDetails={() => onDetails(machineId)}
                onHover={() => setActive(position)}
                onSwitch={() => onSwitch(machine)}
              />
            );
          })}
          {!shown.length ? (
            <p className="px-2 py-2.5 text-menu text-muted-foreground">{t`No machine matches`}</p>
          ) : null}
        </div>
      </div>
      <div className="border-t border-border p-1.5">
        <MachineMenuRow
          dataSlot="connect-machine"
          icon={<AddIcon aria-hidden="true" />}
          label={t`Connect a machine`}
          onSelect={onConnect}
        />
      </div>
      <MachineListFooter onReport={onReport} />
      <MenuKeyHints
        className="px-3"
        keysFirst
        hints={[
          { id: 'menu-move', label: t`Move` },
          { id: 'menu-pick', label: t`Switch` },
          { id: 'menu-open', label: t`Details` },
        ]}
      />
    </>
  );
}

function MachineRow({
  machine,
  active,
  id,
  onSwitch,
  onDetails,
  onHover,
}: {
  machine: MachineEntry;
  active: boolean;
  id: string;
  onSwitch: () => void;
  onDetails: () => void;
  onHover: () => void;
}) {
  const { where, agent, address, local } = machine.identity;
  const KindIcon = local ? LaptopIcon : ServerIcon;
  const showAgent = Boolean(
    agent && agent.trim().toLocaleLowerCase() !== where.trim().toLocaleLowerCase(),
  );
  const rowTooltip =
    !local && address && address !== where
      ? t`${where} (${address}), agent ${agent}`
      : t`${where}, agent ${agent}`;
  return (
    <div
      aria-current={machine.current ? 'true' : undefined}
      aria-selected={active}
      className={cn(
        'group/machine flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md pr-1 pl-2 transition-colors hover:bg-hover',
        active && 'bg-hover',
      )}
      data-machine={machine.identity.endpoint}
      id={id}
      onClick={onSwitch}
      onMouseMove={onHover}
      role="option"
    >
      <KindIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <NamedTooltip label={rowTooltip} side="top">
        <span className="flex h-[1lh] min-w-0 flex-1 flex-wrap content-start items-baseline gap-x-1.5 overflow-hidden text-menu">
          <span
            className={cn(
              'min-w-0 shrink truncate text-foreground',
              machine.current && 'font-medium',
            )}
          >
            {where}
          </span>
          {showAgent ? (
            <span className="shrink-0 whitespace-nowrap text-caption text-muted-foreground">
              {agent}
            </span>
          ) : null}
        </span>
      </NamedTooltip>
      <MachineStatusWord status={machine.rowStatus} />
      <NamedTooltip label={t`Details`} side="right">
        <button
          aria-label={t`Details for ${ph({ where })}`}
          className={cn(
            'grid size-6 shrink-0 cursor-pointer place-items-center rounded-[5px] text-muted-foreground outline-none transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50',
            active
              ? 'opacity-100'
              : 'opacity-0 group-hover/machine:opacity-100 group-focus-within/machine:opacity-100',
          )}
          data-slot="machine-details-button"
          onClick={(event) => {
            event.stopPropagation();
            onDetails();
          }}
          tabIndex={-1}
          type="button"
        >
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </button>
      </NamedTooltip>
    </div>
  );
}

/** "CLIO 0.9.7, up to date", the update when one is ready, and Report a problem. */
function MachineListFooter({ onReport }: { onReport: () => void }) {
  const versions = useSystemVersionStatus();
  const { recheck } = versions;
  useEffect(() => {
    void recheck();
    // Checked once each time the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A browser build carries no release number of its own; the agent's is the CLIO release.
  const [app, runtime] = versions.versions;
  const version = versions.desktopShell
    ? (app?.version ?? runtime?.version)
    : (runtime?.version ?? app?.version);
  const wordmark = brand.wordmark;
  const mismatchRuntime = versions.mismatch?.runtime;
  const state = {
    current: t`up to date`,
    source: versions.sourceLabel ?? '',
    starting: t`the runtime is starting`,
    available: t`update ready`,
    mismatch: mismatchRuntime
      ? t`runtime ${ph({ runtime: mismatchRuntime })} is older than this app`
      : t`the runtime is older than this app`,
    checking: t`checking for updates`,
    unknown: t`not checked yet`,
    unavailable: t`couldn't check for updates`,
    error: t`couldn't check for updates`,
  }[versions.state];
  const text = version ? t`${ph({ wordmark })} ${ph({ version })}, ${ph({ state })}` : wordmark;
  const canRepair = versions.state === 'mismatch' && Boolean(versions.mismatch?.repairAvailable);
  const canUpdate = (versions.state === 'available' || canRepair) && versions.desktopShell;
  return (
    <div
      className="flex min-h-10 shrink-0 items-center gap-2 border-t border-border px-3 py-2"
      data-slot="machines-footer"
    >
      <span
        className={cn(
          'min-w-0 flex-1 text-caption leading-snug text-pretty text-muted-foreground',
          (versions.state === 'available' || versions.state === 'mismatch') && 'text-warning',
        )}
        data-slot="machines-version"
        data-hint={versions.state === 'mismatch' ? versions.message : undefined}
      >
        {text}
      </span>
      {canUpdate ? (
        <Button
          className="h-7 shrink-0 px-2 text-caption"
          disabled={versions.updating}
          onClick={versions.updateAll}
          size="sm"
          type="button"
          variant="outline"
        >
          {canRepair ? t`Repair` : t`Update`}
        </Button>
      ) : null}
      <Button
        className="h-7 shrink-0 px-2 text-caption"
        onClick={onReport}
        size="sm"
        type="button"
        variant="ghost"
      >
        {t`Report a problem`}
      </Button>
    </div>
  );
}

function machineFactsKey(machine: MachineEntry) {
  return queryKeys.key('machine-facts', machine.connection.endpoint, machineIdentityKey(machine));
}

/** A machine's agent version and workspace count, read from that machine. */
function useMachineFacts(machine: MachineEntry) {
  const { resolveConnection } = useConnectionSettings();
  const connection = machine.connection;
  return useQuery({
    enabled: machine.status.tone === 'success',
    queryKey: machineFactsKey(machine),
    queryFn: async ({ signal }) => {
      const repository = createRepository(await resolveConnection(connection));
      const [capabilities, workspaces] = await Promise.all([
        repository.capabilities(signal),
        repository.workspaces(),
      ]);
      return {
        version: displayReleaseVersion(capabilities.service?.version),
        workspaces: workspaces.length,
      };
    },
    retry: false,
    staleTime: 30_000,
  });
}

function MachineDetails({
  machine,
  onBack,
  onClose,
  onSwitch,
  onReport,
  onAddCompute,
  onRename,
  onRemoved,
}: {
  machine: MachineEntry;
  onBack: () => void;
  onClose: () => void;
  onSwitch: () => void;
  onReport: () => void;
  onAddCompute: () => void;
  onRename: () => void;
  onRemoved: () => void;
}) {
  const { forget } = useConnectionSettings();
  const queryClient = useQueryClient();
  const switchConnection = useSwitchConnection();
  const facts = useMachineFacts(machine);
  const versions = useSystemVersionStatus();
  const { where, agent, address, local } = machine.identity;
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const runtimeVersion = machine.current ? versions.versions[1]?.version : facts.data?.version;
  const versionText = runtimeVersion
    ? machine.current && versions.state === 'current'
      ? t`${ph({ version: runtimeVersion })}, up to date`
      : machine.current && versions.state === 'source' && versions.sourceLabel
        ? t`${ph({ version: runtimeVersion })}, ${ph({ source: versions.sourceLabel })}`
        : machine.current && versions.state === 'available'
          ? t`${ph({ version: runtimeVersion })}, update ready`
          : machine.current && versions.state === 'mismatch' && versions.mismatch?.app
            ? t`${ph({ version: runtimeVersion })}, older than this app ${ph({ app: versions.mismatch.app })}`
            : runtimeVersion
    : machine.status.tone === 'success'
      ? t`Reading…`
      : t`Unknown while not connected`;
  const workspaces = facts.data?.workspaces;
  const workspacesText =
    workspaces === undefined
      ? machine.status.tone === 'success'
        ? t`Reading…`
        : t`Unknown while not connected`
      : plural(workspaces, { one: '# workspace', other: '# workspaces' });
  const copyAddress = async () => {
    try {
      await copyText(machine.connection.endpoint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t`The address could not be copied.`);
    }
  };
  const reconnect = () => {
    if (machine.current) {
      onClose();
      void switchConnection(machine.connection, { navigateToWorkspace: false }).then(
        (result) => {
          if (result.status === 'applied') toast(t`Reconnected to ${ph({ where })}`);
        },
        (error: unknown) =>
          toast.error(t`Couldn't connect to ${ph({ where })}`, {
            description: error instanceof Error ? error.message : String(error),
          }),
      );
      return;
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('connection-availability') });
    void queryClient.invalidateQueries({
      queryKey: machineFactsKey(machine),
      exact: true,
    });
  };
  const removableOnDevice = machine.source !== 'infrastructure';
  const removeReason = local
    ? t`This computer can't be removed`
    : machine.current
      ? t`Switch to another machine first`
      : machine.source === 'managed'
        ? t`This computer's own agent can't be removed`
        : undefined;
  const remove = async () => {
    if (removing || removeReason || machine.source !== 'recent') return;
    setRemoving(true);
    try {
      const removed = await forget({ ...machine.connection, source: machine.source });
      if (removed) toast(t`Removed ${ph({ where })}`);
      if (mountedRef.current) onRemoved();
    } catch (error) {
      toast.error(t`Couldn't remove ${ph({ where })}`, {
        description: safeConnectionRemovalError(
          error,
          t`The saved connection could not be removed.`,
        ),
      });
    } finally {
      if (mountedRef.current) setRemoving(false);
    }
  };
  return (
    <>
      <MachineViewHeader
        onBack={onBack}
        title={where}
        trailing={<MachineStatusWord className="pr-1.5" status={machine.status} />}
      />
      <div className={cn(MACHINE_VIEW_BODY, 'py-2')} data-slot="machine-details">
        {!machine.current ? (
          <div className="px-3 pb-2">
            <Button className="h-8 w-full" onClick={onSwitch} type="button">
              <span className="truncate">{t`Switch to ${ph({ where })}`}</span>
            </Button>
          </div>
        ) : null}
        <dl className="flex flex-col pb-1">
          <MachineFact label={t`Agent`} value={agent} />
          <MachineFact label={t`Runs on`} value={where} />
          <MachineFact
            label={t`Address`}
            mono
            value={
              <NamedTooltip label={copied ? t`Copied` : t`Copy address`} side="top">
                <button
                  aria-label={t`Copy address ${ph({ address })}`}
                  className="group/address inline-flex max-w-full min-w-0 items-center gap-1 rounded-[4px] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => void copyAddress()}
                  type="button"
                >
                  <span className="truncate">{address}</span>
                  {copied ? (
                    <CheckIcon aria-hidden="true" className="size-3 shrink-0" />
                  ) : (
                    <CopyIcon
                      aria-hidden="true"
                      className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover/address:opacity-100 group-focus-visible/address:opacity-100"
                    />
                  )}
                </button>
              </NamedTooltip>
            }
          />
          <MachineFact label={t`Version`} value={versionText} />
          <MachineFact label={t`Workspaces`} value={workspacesText} />
        </dl>
        <div className="my-1 border-t border-border" />
        <MachineComputeSection machine={machine} onAdd={onAddCompute} onClose={onClose} />
        <div className="my-1.5 border-t border-border" />
        <div className="flex flex-col px-1.5">
          <MachineMenuRow icon={<RefreshIcon />} label={t`Reconnect`} onSelect={reconnect} />
          <MachineMenuRow icon={<HelpIcon />} label={t`Report a problem`} onSelect={onReport} />
          <MachineMenuRow icon={<EditIcon />} label={t`Rename agent`} onSelect={onRename} />
          {removableOnDevice ? (
            <MachineMenuRow
              destructive
              icon={<DeleteIcon />}
              label={removing ? t`Removing…` : t`Remove machine`}
              onSelect={() => void remove()}
              unavailable={removeReason ?? (removing ? t`Removing…` : undefined)}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Give the machine's agent the person's own name. */
function MachineRename({ machine, onBack }: { machine: MachineEntry; onBack: () => void }) {
  const { rename } = useConnectionSettings();
  const [label, setLabel] = useState(machine.connection.label ?? '');
  const [error, setError] = useState<string>();
  const inputId = useId();
  const save = () => {
    const result = rename({ ...machine.connection, source: machine.source }, label.trim());
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onBack();
  };
  return (
    <>
      <MachineViewHeader onBack={onBack} title={t`Rename agent`} />
      <form
        className="flex flex-col gap-2 px-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label className="text-caption font-medium text-foreground" htmlFor={inputId}>
          {t`Agent name`}
        </label>
        <Input
          aria-invalid={Boolean(error)}
          autoFocus
          className="h-8 text-menu"
          id={inputId}
          onChange={(event) => {
            setLabel(event.target.value);
            setError(undefined);
          }}
          placeholder={machine.identity.agent}
          value={label}
        />
        {error ? (
          <p className="text-caption text-destructive" role="alert">
            {error}
          </p>
        ) : (
          <p className="text-caption text-muted-foreground">
            {t`Leave it empty to use the name from the machine.`}
          </p>
        )}
        <Button className="h-8 w-full" type="submit">
          {t`Save`}
        </Button>
      </form>
    </>
  );
}
