import {
  ServerIcon,
} from 'lucide-react';
import { AddIcon } from '@/lib/icon-vocabulary';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { NamedTooltip } from '../primitives/icon-button';
import { StepList, type StepListStep } from '../primitives/step-list';
import type { MachineStatus } from './machine-identity';
import { MachineStatusWord } from './machine-status';
import { MachineSectionLabel, MachineViewHeader, MACHINE_VIEW_BODY } from './machine-panel-parts';
import { ph, t } from '@lingui/core/macro';

/*
 * Compute an agent can send jobs to. The sites, their checks and the saved
 * lists are placeholders kept in this browser until the agent reports its
 * own sites; each machine keeps its own list.
 */

type SiteSignIn = 'globus' | 'tacc' | undefined;

interface ComputeSite {
  id: string;
  name: string;
  organisation: string;
  adapter: () => string;
  signIn: SiteSignIn;
}

const KNOWN_SITES: readonly ComputeSite[] = [
  {
    id: 'delta',
    name: 'Delta',
    organisation: 'NCSA',
    adapter: () => t`SSH profile deltaai`,
    signIn: undefined,
  },
  {
    id: 'vista',
    name: 'Vista',
    organisation: 'TACC',
    adapter: () => t`TACC sign-in`,
    signIn: 'tacc',
  },
  {
    id: 'aurora',
    name: 'Aurora',
    organisation: 'ALCF',
    adapter: () => 'Globus',
    signIn: 'globus',
  },
  {
    id: 'polaris',
    name: 'Polaris',
    organisation: 'ALCF',
    adapter: () => 'Globus',
    signIn: 'globus',
  },
];

type ComputeState = 'ready' | 'no-allocation' | 'needs-sign-in' | 'unreachable' | 'checking';

interface SavedSite {
  id: string;
  state: ComputeState;
}

const STORAGE_KEY = 'clio.machine-compute.v1';
const CHECK_MS = 900;
const SIGN_IN_MS = 1600;
const listeners = new Set<() => void>();
let snapshot: Record<string, SavedSite[]> | undefined;

function readAll(): Record<string, SavedSite[]> {
  if (snapshot) return snapshot;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    snapshot = parsed && typeof parsed === 'object' ? (parsed as Record<string, SavedSite[]>) : {};
  } catch {
    snapshot = {};
  }
  return snapshot;
}

function writeSites(endpoint: string, update: (sites: SavedSite[]) => SavedSite[]): void {
  const all = readAll();
  snapshot = { ...all, [endpoint]: update(all[endpoint] ?? []) };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // A full or blocked store keeps the list for this visit only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useSavedSites(endpoint: string): readonly SavedSite[] {
  const all = useSyncExternalStore(subscribe, readAll, readAll);
  return all[endpoint] ?? EMPTY;
}

const EMPTY: readonly SavedSite[] = [];

/** What a check finds; the placeholder sites answer the same way every time. */
function checkedState(siteId: string): ComputeState {
  return siteId === 'aurora' ? 'no-allocation' : 'ready';
}

function computeStatus(state: ComputeState): MachineStatus {
  switch (state) {
    case 'ready':
      return { word: t`Ready`, tone: 'idle' };
    case 'no-allocation':
      return { word: t`No allocation`, tone: 'warning' };
    case 'needs-sign-in':
      return { word: t`Needs sign-in`, tone: 'warning' };
    case 'checking':
      return { word: t`Checking`, tone: 'running' };
    default:
      return { word: t`Unreachable`, tone: 'error' };
  }
}

function siteMeta(site: ComputeSite): string {
  const organisation = site.organisation;
  const adapter = site.adapter();
  return t`${organisation}, ${adapter}`;
}

function SiteRow({
  site,
  trailing,
  onSelect,
  label,
}: {
  site: ComputeSite;
  trailing: ReactNode;
  onSelect: () => void;
  label: string;
}) {
  return (
    <button
      aria-label={label}
      className="flex h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50"
      data-compute-site={site.id}
      data-truncation-scope=""
      onClick={onSelect}
      type="button"
    >
      <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-menu text-foreground">{site.name}</span>
        <span className="truncate text-caption text-muted-foreground">{siteMeta(site)}</span>
      </span>
      {trailing}
    </button>
  );
}

/** "<agent> can reach": the compute this machine's agent sends jobs to. */
export function MachineComputeSection({
  endpoint,
  agent,
  onAdd,
  computePage,
}: {
  endpoint: string;
  agent: string;
  onAdd: () => void;
  /** Opens the Compute page; absent when it cannot open from here. */
  computePage?: { open?: () => void; unavailable?: string };
}) {
  const saved = useSavedSites(endpoint);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const checkAgain = (id: string) => {
    writeSites(endpoint, (sites) =>
      sites.map((site) => (site.id === id ? { ...site, state: 'checking' } : site)),
    );
    timers.current.push(
      window.setTimeout(
        () =>
          writeSites(endpoint, (sites) =>
            sites.map((site) => (site.id === id ? { ...site, state: checkedState(id) } : site)),
          ),
        CHECK_MS,
      ),
    );
  };
  const rows = saved.flatMap((entry) => {
    const site = KNOWN_SITES.find((known) => known.id === entry.id);
    return site ? [{ site, entry }] : [];
  });
  const open = computePage?.open;
  const unavailable = computePage?.unavailable;
  const openButton = (
    <button
      aria-disabled={open ? undefined : true}
      aria-description={unavailable}
      className={cn(
        'h-6 shrink-0 rounded-[5px] px-1.5 text-caption font-medium text-primary outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50',
        !open && 'cursor-not-allowed text-muted-foreground opacity-60 hover:bg-transparent',
      )}
      data-slot="open-compute"
      onClick={open}
      type="button"
    >
      {t`Open Compute`}
    </button>
  );
  return (
    <section aria-label={t`${ph({ agent })} can reach`} className="flex flex-col">
      <MachineSectionLabel
        trailing={
          unavailable ? (
            <NamedTooltip label={unavailable} side="top">
              {openButton}
            </NamedTooltip>
          ) : (
            openButton
          )
        }
      >
        {t`${ph({ agent })} can reach`}
      </MachineSectionLabel>
      <div className="flex flex-col px-1.5">
        {rows.length ? (
          rows.map(({ site, entry }) => {
            const status = computeStatus(entry.state);
            const name = site.name;
            const word = status.word;
            return (
              <SiteRow
                key={site.id}
                label={t`${name}, ${word}. Check again`}
                onSelect={() => checkAgain(site.id)}
                site={site}
                trailing={<MachineStatusWord status={status} />}
              />
            );
          })
        ) : (
          <p className="px-2.5 py-2 text-menu text-muted-foreground">
            {t`${ph({ agent })} can't reach any compute yet`}
          </p>
        )}
        <button
          className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left text-menu text-foreground outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50"
          data-slot="add-compute"
          onClick={onAdd}
          type="button"
        >
          <AddIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{t`Add compute for ${ph({ agent })}`}</span>
        </button>
      </div>
    </section>
  );
}

type AddStep = 'sign-in' | 'check' | 'save' | 'done';

/** The Add compute sub-view: known sites, then the steps that add one. */
export function MachineAddComputeView({
  endpoint,
  agent,
  onBack,
}: {
  endpoint: string;
  agent: string;
  onBack: () => void;
}) {
  const saved = useSavedSites(endpoint);
  const [adding, setAdding] = useState<{ site: ComputeSite; step: AddStep }>();
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const later = (ms: number, run: () => void) => {
    timers.current.push(window.setTimeout(run, ms));
  };
  const add = (site: ComputeSite) => {
    setAdding({ site, step: site.signIn ? 'sign-in' : 'check' });
    const checkAt = site.signIn ? SIGN_IN_MS : 0;
    later(checkAt, () => setAdding({ site, step: 'check' }));
    later(checkAt + CHECK_MS, () => setAdding({ site, step: 'save' }));
    later(checkAt + CHECK_MS * 1.5, () => {
      writeSites(endpoint, (sites) => [
        ...sites.filter((entry) => entry.id !== site.id),
        { id: site.id, state: checkedState(site.id) },
      ]);
      setAdding({ site, step: 'done' });
      later(500, onBack);
    });
  };
  const available = KNOWN_SITES.filter((site) => !saved.some((entry) => entry.id === site.id));
  const title = t`Add compute for ${ph({ agent })}`;
  return (
    <>
      <MachineViewHeader onBack={onBack} title={title} />
      <div className={cn(MACHINE_VIEW_BODY, 'py-1.5')}>
        {adding ? (
          <StepList
            className="px-3 py-2"
            label={t`Adding ${ph({ site: adding.site.name })}`}
            steps={addSteps(adding.site, adding.step, agent)}
          />
        ) : (
          <>
            <MachineSectionLabel>{t`Known sites`}</MachineSectionLabel>
            <div className="flex flex-col px-1.5">
              {available.length ? (
                available.map((site) => {
                  const name = site.name;
                  return (
                    <SiteRow
                      key={site.id}
                      label={t`Add ${name}`}
                      onSelect={() => add(site)}
                      site={site}
                      trailing={
                        <AddIcon
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      }
                    />
                  );
                })
              ) : (
                <p className="px-2.5 py-2 text-menu text-muted-foreground">
                  {t`Every known site is already added.`}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function addSteps(site: ComputeSite, step: AddStep, agent: string): StepListStep[] {
  const order: AddStep[] = ['sign-in', 'check', 'save', 'done'];
  const at = order.indexOf(step);
  const state = (own: AddStep): StepListStep['state'] => {
    const index = order.indexOf(own);
    return index < at ? 'done' : index === at ? 'current' : 'todo';
  };
  const name = site.name;
  const steps: StepListStep[] = [];
  if (site.signIn) {
    steps.push({
      id: 'sign-in',
      label: site.signIn === 'globus' ? t`Sign in with Globus` : t`Sign in to TACC`,
      meta: step === 'sign-in' ? t`Waiting for you in the browser` : undefined,
      state: state('sign-in'),
    });
  }
  steps.push(
    { id: 'check', label: t`Check ${name} for queues and accounts`, state: state('check') },
    { id: 'save', label: t`Save to ${ph({ agent })}'s compute`, state: state('save') },
  );
  return steps;
}
