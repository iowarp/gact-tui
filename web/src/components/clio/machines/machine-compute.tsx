import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircleIcon, ServerIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { pluginPageRoute } from '@/lib/a2ui/plugin-pages';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatList } from '@clio/view-kit/react/locale-format';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import {
  checkComputeEndpoint,
  machineComputeKey,
  startAddingCompute,
  useMachineCompute,
  useMachineRepository,
  type ComputeEndpoint,
} from './machine-compute-surface';
import type { MachineStatus } from './machine-identity';
import { MachineStatusWord } from './machine-status';
import { MachineSectionLabel, MachineViewHeader, MACHINE_VIEW_BODY } from './machine-panel-parts';
import type { MachineEntry } from './use-machines';
import { ph, t } from '@lingui/core/macro';

/** Relay's endpoint status, in the menu's words. */
function computeStatus(endpoint: ComputeEndpoint, checking: boolean): MachineStatus | undefined {
  if (checking) return { word: t`Checking`, tone: 'running' };
  switch (endpoint.status) {
    case 'ready':
      return { word: t`Ready`, tone: 'success' };
    case 'needs_sign_in':
      return { word: t`Needs sign-in`, tone: 'warning' };
    case 'checking':
      return { word: t`Checking`, tone: 'running' };
    case 'unavailable':
      return { word: t`Unavailable`, tone: 'error' };
    default:
      return endpoint.statusLabel ? { word: endpoint.statusLabel, tone: 'idle' } : undefined;
  }
}

function joined(parts: readonly (string | undefined)[]): string {
  return formatList(parts.filter((part): part is string => Boolean(part)));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function SiteRow({
  id,
  name,
  meta,
  trailing,
  onSelect,
  label,
  unavailable,
}: {
  id: string;
  name: string;
  meta?: string;
  trailing?: ReactNode;
  onSelect: () => void;
  label: string;
  /** Why the row can't be chosen from here. */
  unavailable?: string;
}) {
  const row = (
    <button
      aria-description={unavailable}
      aria-disabled={unavailable ? true : undefined}
      aria-label={label}
      className={cn(
        'flex h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50',
        unavailable && 'cursor-not-allowed opacity-60 hover:bg-transparent',
      )}
      data-compute-site={id}
      data-truncation-scope=""
      onClick={unavailable ? undefined : onSelect}
      type="button"
    >
      <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-menu text-foreground">{name}</span>
        {meta ? <span className="truncate text-caption text-muted-foreground">{meta}</span> : null}
      </span>
      {trailing}
    </button>
  );
  return unavailable ? (
    <NamedTooltip label={unavailable} side="top">
      {row}
    </NamedTooltip>
  ) : (
    row
  );
}

function SectionNote({ children, detail }: { children: ReactNode; detail?: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-2.5 py-2">
      <p className="text-menu text-muted-foreground">{children}</p>
      {detail ? <p className="text-caption break-words text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

function TextAction({
  children,
  onClick,
  unavailable,
  slot,
}: {
  children: ReactNode;
  onClick?: () => void;
  unavailable?: string;
  slot: string;
}) {
  const button = (
    <button
      aria-description={unavailable}
      aria-disabled={onClick ? undefined : true}
      className={cn(
        'h-6 shrink-0 rounded-[5px] px-1.5 text-caption font-medium text-primary outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50',
        !onClick && 'cursor-not-allowed text-muted-foreground opacity-60 hover:bg-transparent',
      )}
      data-slot={slot}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
  return unavailable ? (
    <NamedTooltip label={unavailable} side="top">
      {button}
    </NamedTooltip>
  ) : (
    button
  );
}

/** "<agent> can reach": the endpoints Relay on this machine sends jobs to. */
export function MachineComputeSection({
  machine,
  onAdd,
  onClose,
}: {
  machine: MachineEntry;
  onAdd: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const repository = useMachineRepository(machine);
  const compute = useMachineCompute(machine);
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const { agent, where } = machine.identity;
  const connected = machine.status.tone === 'success';
  const data = compute.data;
  const page = data?.kind === 'ready' ? data.page : undefined;
  const elsewhere = t`Switch to ${ph({ where })} to open its Compute page`;
  const openReason = !connected
    ? t`Unknown while not connected`
    : !machine.current
      ? elsewhere
      : data?.kind === 'missing'
        ? t`Relay isn't installed on ${ph({ where })}`
        : data?.kind === 'unavailable'
          ? data.reason || t`The Compute page isn't available`
          : undefined;
  const openPage =
    page && machine.current
      ? () => {
          onClose();
          navigate(pluginPageRoute(page));
        }
      : undefined;
  const checkAgain = async (endpoint: ComputeEndpoint) => {
    setChecking((ids) => new Set(ids).add(endpoint.id));
    try {
      await checkComputeEndpoint(await repository(), endpoint.id);
    } catch (error) {
      toast.error(t`Couldn't check ${ph({ site: endpoint.title })}`, {
        description: errorText(error),
      });
    } finally {
      await queryClient.invalidateQueries({ queryKey: machineComputeKey(machine) });
      setChecking((ids) => {
        const next = new Set(ids);
        next.delete(endpoint.id);
        return next;
      });
    }
  };
  const label = t`${ph({ agent })} can reach`;
  let body: ReactNode;
  if (!connected) body = <SectionNote>{t`Unknown while not connected`}</SectionNote>;
  else if (compute.isPending) body = <SectionNote>{t`Reading…`}</SectionNote>;
  else if (compute.isError)
    body = (
      <SectionNote detail={errorText(compute.error)}>
        {t`Couldn't read what ${ph({ agent })} can reach`}
      </SectionNote>
    );
  else if (data?.kind === 'missing')
    body = (
      <div className="flex items-center gap-2 px-2.5 py-2">
        <p className="min-w-0 flex-1 text-menu text-muted-foreground">
          {t`${ph({ agent })} needs Relay to reach compute`}
        </p>
        <TextAction
          onClick={
            machine.current
              ? () => {
                  onClose();
                  navigate('/settings/plugins');
                }
              : undefined
          }
          slot="install-relay"
          unavailable={machine.current ? undefined : t`Switch to ${ph({ where })} to install it`}
        >
          {t`Install Relay`}
        </TextAction>
      </div>
    );
  else if (data?.kind === 'unavailable')
    body = <SectionNote>{data.reason || t`The Compute page isn't available`}</SectionNote>;
  else if (data?.kind === 'ready')
    body = (
      <>
        {data.surface.endpoints.length ? (
          data.surface.endpoints.map((endpoint) => {
            const status = computeStatus(endpoint, checking.has(endpoint.id));
            const name = endpoint.title;
            const word = status?.word ?? '';
            return (
              <SiteRow
                id={endpoint.id}
                key={endpoint.id}
                label={status ? t`${name}, ${word}. Check again` : t`${name}. Check again`}
                meta={joined([endpoint.address, endpoint.protocol])}
                name={name}
                onSelect={() => void checkAgain(endpoint)}
                trailing={status ? <MachineStatusWord status={status} /> : undefined}
                unavailable={endpoint.check ? undefined : t`Relay can't check ${ph({ site: name })}`}
              />
            );
          })
        ) : (
          <SectionNote>{t`${ph({ agent })} can't reach any compute yet`}</SectionNote>
        )}
        <AddComputeRow
          agent={agent}
          onAdd={onAdd}
          unavailable={machine.current ? undefined : t`Switch to ${ph({ where })} to add compute`}
        />
      </>
    );
  return (
    <section aria-label={label} className="flex flex-col" data-slot="machine-compute">
      <MachineSectionLabel
        trailing={
          <TextAction onClick={openPage} slot="open-compute" unavailable={openReason}>
            {t`Open Compute`}
          </TextAction>
        }
      >
        {label}
      </MachineSectionLabel>
      <div className="flex flex-col px-1.5">{body}</div>
    </section>
  );
}

function AddComputeRow({
  agent,
  onAdd,
  unavailable,
}: {
  agent: string;
  onAdd: () => void;
  unavailable?: string;
}) {
  const row = (
    <button
      aria-description={unavailable}
      aria-disabled={unavailable ? true : undefined}
      className={cn(
        'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left text-menu text-foreground outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50',
        unavailable && 'cursor-not-allowed opacity-60 hover:bg-transparent',
      )}
      data-slot="add-compute"
      onClick={unavailable ? undefined : onAdd}
      type="button"
    >
      <AddIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{t`Add compute for ${ph({ agent })}`}</span>
    </button>
  );
  return unavailable ? (
    <NamedTooltip label={unavailable} side="top">
      {row}
    </NamedTooltip>
  ) : (
    row
  );
}

/**
 * The Add compute sub-view: the sites Relay offers that this agent can't reach
 * yet. Choosing one opens Relay's add dialog on the Compute page with the site
 * chosen; the page asks for the protocol, tests and saves it.
 */
export function MachineAddComputeView({
  machine,
  onBack,
  onClose,
}: {
  machine: MachineEntry;
  onBack: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const repository = useMachineRepository(machine);
  const compute = useMachineCompute(machine);
  const [opening, setOpening] = useState<string>();
  const { agent } = machine.identity;
  const data = compute.data;
  const start = async (id: string, site?: string) => {
    if (data?.kind !== 'ready' || opening) return;
    setOpening(id);
    try {
      await startAddingCompute(await repository(), site);
      onClose();
      navigate(`${pluginPageRoute(data.page)}?tab=sites&manage=1`);
    } catch (error) {
      toast.error(t`Couldn't start adding compute`, { description: errorText(error) });
      setOpening(undefined);
    }
  };
  const busy = (id: string) =>
    opening === id ? (
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
      />
    ) : (
      <AddIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    );
  let body: ReactNode;
  if (compute.isPending) body = <SectionNote>{t`Reading…`}</SectionNote>;
  else if (compute.isError || data?.kind !== 'ready')
    body = (
      <SectionNote
        detail={
          compute.isError
            ? errorText(compute.error)
            : data?.kind === 'unavailable'
              ? data.reason
              : undefined
        }
      >
        {data?.kind === 'missing'
          ? t`${ph({ agent })} needs Relay to reach compute`
          : t`The Compute page isn't available`}
      </SectionNote>
    );
  else {
    const added = new Set(data.surface.endpoints.map((endpoint) => endpoint.id));
    const sites = data.surface.catalog.filter((site) => !added.has(site.id));
    body = (
      <>
        <MachineSectionLabel>{t`Sites Relay offers`}</MachineSectionLabel>
        <div className="flex flex-col px-1.5">
          {sites.length ? (
            sites.map((site) => {
              const name = site.title;
              return (
                <SiteRow
                  id={site.id}
                  key={site.id}
                  label={opening === site.id ? t`Opening ${name}` : t`Add ${name}`}
                  meta={joined([site.subtitle, joined(site.ways)])}
                  name={name}
                  onSelect={() => void start(site.id, site.id)}
                  trailing={busy(site.id)}
                />
              );
            })
          ) : (
            <SectionNote>{t`Every site Relay offers is already added`}</SectionNote>
          )}
          <SiteRow
            id="other"
            label={t`Another computer or address`}
            meta={t`A saved SSH host or your own endpoint`}
            name={t`Another computer or address`}
            onSelect={() => void start('other')}
            trailing={busy('other')}
          />
        </div>
        <p className="px-4 pt-1.5 pb-1 text-caption text-muted-foreground">
          {t`The Compute page asks how to connect, tests it and saves it.`}
        </p>
      </>
    );
  }
  return (
    <>
      <MachineViewHeader onBack={onBack} title={t`Add compute for ${ph({ agent })}`} />
      <div className={cn(MACHINE_VIEW_BODY, 'py-1.5')}>{body}</div>
    </>
  );
}
