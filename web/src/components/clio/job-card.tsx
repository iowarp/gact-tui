import { plural, t } from '@lingui/core/macro';
import { useQuery } from '@tanstack/react-query';
import {
  CircleAlertIcon,
  FileIcon,
  FileTextIcon,
  MonitorIcon,
  PackageIcon,
  ServerIcon,
} from 'lucide-react';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Fragment, lazy, Suspense, useState, type ReactNode } from 'react';
import { formatBytes, formatDuration } from '@clio/view-kit/react/format';
import {
  formatJobChargeCost,
  jobCoresFact,
  jobNodesFact,
  jobRequestedWorkloadFact,
  jobReservedCapacityFact,
} from '@/lib/job-charge';
import {
  componentShape,
  type JobAdvisory,
  type JobClock,
  type JobComponent,
  type JobCoupling,
  type JobEndOutputStream,
  type JobHealth,
  type JobSnapshot,
  withPlannedNode,
} from '@/lib/job-snapshot';
import { formatDateTime, formatList } from '@clio/view-kit/react/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { useNow } from '@/hooks/use-now';
import { useRepository } from '@/hooks/use-repository';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import type { RunRow } from '@/routes/runs-rows';
import { ActivityDisclosure } from './activity-row';
import { FileViewerShell } from './file-viewer-shell';
import { RunProgressBar, RunStateWord, RunStatusMark } from './run-list-row';
import { runStateLabel } from './run-presentation';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';

const FileReader = lazy(async () => ({ default: (await import('./file-text-view')).FileTextView }));

/** Nodes a stack draws one by one; a larger component draws three, a gap and its front node. */
const DRAWN_NODES = 3;
/** Depth of the plain gap between a large component's front node and the three behind it. */
const GAP_SLOTS = 1;

type RunState = RunRow['state'];

/**
 * A job's state in the words and marks of a run row: a ring while it waits in
 * the queue, the spinner while it runs, ✓ done, a red ⚠ when it failed or ran
 * out of time, × when cancelled or declined. `detail` says what it waits on or
 * why it ended. A planned job has none; the ask that carries it speaks for it.
 */
function jobRunState(job: JobSnapshot): { state: RunState; detail?: string } | null {
  switch (job.phase) {
    case 'planned':
      return null;
    case 'submitted':
      return { state: 'queued', detail: t`Submitted, waiting for the scheduler` };
    case 'queued':
      return { state: 'queued', detail: queueDetail(job) };
    case 'running':
      return { state: 'running' };
    case 'ending':
      return { state: 'running', detail: t`Finishing` };
    case 'ended': {
      const headline = cleanJobProse(job.end?.headline?.trim());
      switch (job.outcome) {
        case 'succeeded':
          return {
            state: 'completed',
            detail: headline && headline.toLowerCase() !== 'succeeded' ? headline : undefined,
          };
        case 'needs_decision':
          return {
            state: 'completed',
            detail: headline || t`Done, decision needed`,
          };
        case 'failed':
          return {
            state: 'failed',
            detail: headline && headline.toLowerCase() !== 'failed' ? summarizeErrorDetail(headline) : undefined,
          };
        case 'cancelled':
          return {
            state: 'cancelled',
            detail: headline && headline.toLowerCase() !== 'cancelled' ? headline : undefined,
          };
        // The person said no to the job's ask, so nothing was submitted.
        case 'declined':
          return { state: 'cancelled', detail: headline || t`You declined` };
        case 'timed_out':
          // Interactive servers (e.g. ParaView) reaching their wall-time cap stop normally.
          if (job.kind === 'serve') {
            return { state: 'stopped', detail: headline || t`Time limit reached` };
          }
          return { state: 'failed', detail: headline || t`Ran out of time` };
        case PAST_LIMIT:
          if (job.kind === 'serve') {
            return { state: 'stopped', detail: t`Time limit reached` };
          }
          return { state: 'failed', detail: t`Time limit passed` };
        default:
          return { state: 'stopped', detail: headline || undefined };
      }
    }
    default:
      return null;
  }
}

/** What a queued job waits on: the scheduler's reason and its place in the queue. */
function queueDetail(job: JobSnapshot): string | undefined {
  const reason = job.queue?.reason?.trim();
  const position = job.queue?.position;
  if (reason && position) return t`Waiting on ${reason}, position ${position}`;
  if (reason) return t`Waiting on ${reason}`;
  if (position) return t`Position ${position} in the queue`;
  return undefined;
}

/** A component's own state as a run state, so its mark is a run row's. */
function componentRunState(state: string | null | undefined): RunState | null {
  switch (state) {
    case 'waiting':
      return 'queued';
    case 'starting':
    case 'running':
      return 'running';
    case 'done':
      return 'completed';
    case 'stopped':
      return 'stopped';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

/**
 * Reconcile a component's state with its owning ended job so a stopped or cancelled
 * server/job never draws a contradicting red "Failed" node inside the card.
 */
function reconciledComponent(component: JobComponent, jobState: RunState | undefined): JobComponent {
  if (
    (jobState === 'stopped' || jobState === 'cancelled') &&
    (component.state === 'failed' || component.state === 'running' || component.state === 'starting')
  ) {
    return { ...component, state: jobState, nodes_running: 0 };
  }
  return component;
}

/** A component's state line: the run row's mark beside the words. */
function ComponentState({ component, phase }: { component: JobComponent; phase: string }) {
  const label = componentStateLabel(component, phase);
  const state = componentRunState(component.state);
  if (!label) return null;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-meta text-muted-foreground',
        state === 'running' && 'text-accent-foreground',
        state === 'failed' && 'text-destructive-text',
      )}
    >
      {state ? <RunStatusMark cancelRequested={false} className="size-3" row={{ state }} /> : null}
      {label}
    </span>
  );
}

/**
 * What the card is called: the job's own name (when distinct from a bare command),
 * else the action/job/package title passed from the tool row or run record, else
 * what its components are (an install names its package), else what kind of job
 * it is, else where it runs.
 */
function jobTitle(job: JobSnapshot, title?: string): string {
  const preferred = title?.trim();
  const declared = job.label?.trim();
  const only = job.components.length === 1 ? job.components[0] : undefined;
  const name = only ? componentName(only) : undefined;
  if (declared && (!preferred || declared !== name)) return declared;
  if (preferred) return preferred;
  if (only && name) {
    return componentShape(only) === 'install' ? t`${name} install` : name;
  }
  if (job.components.length) return formatList(job.components.map(componentName));
  if (job.kind === 'install') return t`Software install`;
  const site = job.site?.label || job.site?.id;
  return site ? t`Job on ${site}` : t`Scheduler job`;
}

/**
 * Counted progress of the job's current step: the task's own counts, else the
 * "41 of 112" its step text names. Whole percent, or undefined.
 */
function stepPercent(job: JobSnapshot): { percent: number; counted?: string } | undefined {
  let completed = job.progress?.completed;
  let total = job.progress?.total;
  let counted: string | undefined;
  if (completed != null && total != null) {
    counted = t`${completed} of ${total}`;
  } else {
    const named = job.step ? /\b(\d+)\s+(?:of|\/)\s+(\d+)\b/u.exec(job.step) : null;
    if (!named) return undefined;
    completed = Number(named[1]);
    total = Number(named[2]);
  }
  if (!total || total <= 0) return undefined;
  const percent = Math.max(0, Math.min(100, Math.round((completed / total) * 100)));
  return { percent, counted };
}

function componentStateLabel(component: JobComponent, phase: string): string | null {
  const nodes = component.nodes ?? 0;
  const running = component.nodes_running ?? 0;
  // A planned job's components are planned too, whether or not the card says so.
  switch (component.state ?? (phase === 'planned' ? 'planned' : null)) {
    case 'planned':
      return t({ message: 'Planned', context: 'job component not submitted yet' });
    case 'waiting':
      return t`Waiting for nodes`;
    case 'starting':
      return t`Starting`;
    case 'running':
      return nodes > 1 && running > 0 && running < nodes
        ? t`${running} of ${nodes} running`
        : t`Running`;
    case 'done':
      return t`Done`;
    case 'stopped':
      return t`Stopped`;
    case 'failed':
      return t`Failed`;
    case 'cancelled':
      return t`Cancelled`;
    default:
      return null;
  }
}

function componentName(component: JobComponent): string {
  return component.label || component.id;
}

/**
 * What a compute node says on its face: the ranks it runs (each node's share when the
 * component spans several and they divide evenly), else how many nodes the component
 * takes. Nothing when the plan states neither.
 */
function nodeFace(component: JobComponent): string | null {
  const nodes = component.nodes ?? null;
  const ranks = component.ranks ?? null;
  if (ranks != null && ranks > 0) {
    if (nodes != null && nodes > 1) {
      if (ranks % nodes === 0) {
        const each = ranks / nodes;
        return plural(each, { one: '# rank each', other: '# ranks each' });
      }
      return plural(ranks, { one: '# rank in all', other: '# ranks in all' });
    }
    return plural(ranks, { one: '# rank', other: '# ranks' });
  }
  if (nodes != null && nodes > 0) return plural(nodes, { one: '# node', other: '# nodes' });
  return null;
}

type NodeLook = 'planned' | 'allocated' | 'running' | 'done' | 'failed';

/** The nodes a stack draws, front first, each with the state it shows. */
function drawnNodes(component: JobComponent, phase: string): NodeLook[] {
  const nodes = Math.max(1, component.nodes ?? 1);
  const drawn = nodes > DRAWN_NODES ? DRAWN_NODES + 1 : nodes;
  if (component.state === 'failed') return Array.from({ length: drawn }, () => 'failed');
  if (component.state === 'done') return Array.from({ length: drawn }, () => 'done');
  const over = phase === 'ended';
  const running = over ? 0 : Math.min(nodes, component.nodes_running ?? 0);
  const allocated = over ? 0 : Math.min(nodes, Math.max(running, component.nodes_allocated ?? 0));
  const share = (count: number) => (count >= nodes ? drawn : Math.round((count / nodes) * drawn));
  const runningDrawn = share(running);
  const allocatedDrawn = share(allocated);
  return Array.from({ length: drawn }, (_, index) =>
    index < runningDrawn ? 'running' : index < allocatedDrawn ? 'allocated' : 'planned',
  );
}

const NODE_LOOK: Record<NodeLook, string> = {
  planned: 'border-foreground/45',
  allocated: 'border-info/70',
  running: 'border-info',
  done: 'border-success/60',
  failed: 'border-destructive/70',
};

const NODE_TINT: Record<NodeLook, string> = {
  planned: '',
  allocated: 'bg-info/10',
  running: 'bg-info/25',
  done: 'bg-success/15',
  failed: 'bg-destructive/20',
};

interface StackGeometry {
  width: number;
  height: number;
  stepX: number;
  stepY: number;
  box: string;
}

const NODE_GEOMETRY: StackGeometry = {
  width: 96,
  height: 46,
  stepX: 6,
  stepY: 5,
  box: 'rounded-sm',
};

const SERVICE_GEOMETRY: StackGeometry = {
  width: 72,
  height: 60,
  stepX: 13,
  stepY: 3,
  box: 'rounded-md origin-bottom-left [transform:rotateY(-28deg)_skewY(-4deg)]',
};

/**
 * A component's nodes as a parallax stack, one outline per node: up to three
 * drawn one by one, a larger component as three, a plain gap and its front
 * node, the name's count saying how many there are.
 */
function NodeStack({
  component,
  phase,
  shape,
}: {
  component: JobComponent;
  phase: string;
  shape: 'nodes' | 'service' | 'install';
}) {
  const looks = drawnNodes(component, phase);
  const gap = looks.length > DRAWN_NODES;
  const geometry = shape === 'service' ? SERVICE_GEOMETRY : NODE_GEOMETRY;
  // Depth slots from the front: the front node, then a plain gap when there is one.
  const slots = looks.map((_, index) => (gap && index > 0 ? index + GAP_SLOTS : index));
  const depth = slots[slots.length - 1] ?? 0;
  const face = shape === 'nodes' ? nodeFace(component) : null;
  // A compute node always says something: its ranks or count, else the server it is.
  const Icon =
    shape === 'service'
      ? MonitorIcon
      : shape === 'install'
        ? PackageIcon
        : face
          ? null
          : ServerIcon;
  const backNodes = looks
    .map((look, index) => ({ look, index, slot: slots[index] ?? index }))
    .slice(1)
    .reverse();
  const frontLook = looks[0];
  return (
    <span
      className={cn(
        'relative inline-flex max-w-full shrink-0',
        shape === 'service' && '[perspective:240px]',
      )}
      data-drawn-nodes={looks.length}
      style={{
        paddingTop: depth * geometry.stepY,
        paddingRight: depth * geometry.stepX,
      }}
    >
      {backNodes.map(({ look, index, slot }) => (
        <span
          aria-hidden={true}
          className={cn(
            'absolute flex items-center justify-center overflow-hidden border bg-background',
            geometry.box,
            NODE_LOOK[look],
          )}
          data-node={look}
          key={index}
          style={{
            left: slot * geometry.stepX,
            right: (depth - slot) * geometry.stepX,
            top: (depth - slot) * geometry.stepY,
            bottom: slot * geometry.stepY,
          }}
        >
          <span className={cn('absolute inset-0', NODE_TINT[look])} />
        </span>
      ))}
      {frontLook ? (
        <span
          aria-hidden={face ? undefined : true}
          className={cn(
            'relative flex items-center justify-center overflow-hidden border bg-background',
            geometry.box,
            NODE_LOOK[frontLook],
          )}
          data-node={frontLook}
          style={{
            minWidth: geometry.width,
            height: geometry.height,
          }}
        >
          <span className={cn('absolute inset-0', NODE_TINT[frontLook])} />
          {face ? (
            <span
              className="relative whitespace-nowrap px-3 text-center text-meta leading-tight text-foreground tabular-nums"
              data-slot="job-node-face"
            >
              {face}
            </span>
          ) : Icon ? (
            <Icon aria-hidden="true" className="relative size-4 text-muted-foreground" />
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

function ComponentBlock({
  component,
  phase,
  placed,
  named = true,
}: {
  component: JobComponent;
  phase: string;
  /** Whether the job has several components, so where each runs tells them apart. */
  placed: boolean;
  /** Whether the node says its name and state; the card's head already does for a stand-in. */
  named?: boolean;
}) {
  const nodes = component.nodes ?? null;
  const hosts = component.hosts?.length ? component.hosts.join(', ') : undefined;
  const name = componentName(component);
  const shape = componentShape(component);
  // One node is one outline; the count only speaks for a larger stack.
  const counted = nodes != null && nodes > 1;
  return (
    <div
      className="flex min-w-0 flex-col items-center gap-1 text-center"
      data-component-id={component.id}
      data-component-state={component.state ?? undefined}
      data-slot="job-component"
      data-hint={hosts}
    >
      <NodeStack component={component} phase={phase} shape={shape} />
      {named ? (
        <>
          <span className="line-clamp-2 max-w-44 font-medium break-words text-foreground">
            {counted ? t`${name} ×${nodes}` : name}
          </span>
          <ComponentState component={component} phase={phase} />
        </>
      ) : null}
      {placed && component.host_slice ? (
        <span className="max-w-40 truncate text-meta text-muted-foreground">
          {hostSlice(component.host_slice)}
        </span>
      ) : null}
    </div>
  );
}

/** JARVIS's host slice (`start:end`, end exclusive) as the nodes it names, counted from 1. */
function hostSlice(slice: string): string {
  const range = /^(\d+):(\d+)$/.exec(slice.trim());
  if (!range) return slice;
  const first = Number(range[1]) + 1;
  const last = Number(range[2]);
  return first === last ? t`Node ${first}` : t`Nodes ${first} to ${last}`;
}

function couplingLabel(coupling: JobCoupling): string {
  if (coupling.label) return coupling.label;
  return coupling.kind === 'stream' ? t`Streams to` : t`Feeds`;
}

/** The coupling between two neighbours: an arrow with its label; it points down when narrow. */
function CouplingArrow({ coupling }: { coupling: JobCoupling | null }) {
  const dash = coupling ? undefined : '3 3';
  return (
    <div
      className="flex shrink-0 flex-col items-center gap-1 self-center text-muted-foreground @max-[420px]/job:flex-row @max-[420px]/job:gap-2"
      data-slot="job-coupling"
    >
      <svg
        aria-hidden="true"
        className="h-3 w-24 @max-[420px]/job:hidden"
        fill="none"
        viewBox="0 0 64 12"
      >
        <path
          d="M2 6h56m-6-5 6 5-6 5"
          stroke="currentColor"
          strokeDasharray={dash}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </svg>
      <svg
        aria-hidden="true"
        className="hidden h-10 w-3 @max-[420px]/job:block"
        fill="none"
        viewBox="0 0 12 40"
      >
        <path
          d="M6 2v34m-5-6 5 6 5-6"
          stroke="currentColor"
          strokeDasharray={dash}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </svg>
      {coupling ? (
        <span className="max-w-24 truncate text-meta">{couplingLabel(coupling)}</span>
      ) : null}
    </div>
  );
}

/** Components in pipeline order, each with the coupling that leads to it from the one before. */
function orderedComponents(job: JobSnapshot) {
  const components = job.components;
  return components.map((component, index) => {
    const previous = index > 0 ? components[index - 1] : undefined;
    const coupling =
      previous &&
      (job.couplings.find((link) => link.from === previous.id && link.to === component.id) ??
        job.couplings.find((link) => link.from === component.id && link.to === previous.id));
    return { component, coupling: previous ? (coupling ?? null) : undefined };
  });
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1.5" data-slot="job-fact">
      <span className="text-meta text-muted-foreground">{label}</span>
      <span className="truncate font-mono text-foreground">{value}</span>
    </span>
  );
}

/** A scheduler fact the job leaves to the site's own default. */
function SiteDefault() {
  return <span className="font-sans text-muted-foreground">{t`site default`}</span>;
}

/** A wall time as the scheduler states it: whole hours and minutes, seconds only when short. */
function wallTime(milliseconds: number): string {
  // Clocks on the site and here differ a little; `wall` never shows a start ahead of now.
  return formatDuration(milliseconds, 'wall');
}

/**
 * Slack past a job's limit before the card stops calling it running: the
 * scheduler ends it at the limit, and the site's update can take a minute or
 * two to arrive.
 */
const LIMIT_GRACE_MS = 2 * 60_000;
/** The outcome a card draws when the limit passed and no end was reported. */
const PAST_LIMIT = 'past_limit';

/** When a running job is past its limit for sure, or null without a start and a limit. */
function limitEndsAt(job: JobSnapshot): number | null {
  if (job.time_limit_s == null || !job.started_at) return null;
  const started = Date.parse(job.started_at);
  return Number.isNaN(started) ? null : started + job.time_limit_s * 1000 + LIMIT_GRACE_MS;
}

/**
 * A job the scheduler must have ended, since its limit passed, whose end has
 * not arrived: drawn ended at its limit, with no outcome claimed and no node
 * still running.
 */
function pastLimit(job: JobSnapshot, endsAt: number): JobSnapshot {
  return {
    ...job,
    phase: 'ended',
    outcome: PAST_LIMIT,
    ended_at: new Date(endsAt - LIMIT_GRACE_MS).toISOString(),
    step: null,
    components: job.components.map((component) =>
      component.state === 'done' || component.state === 'failed' || component.state === 'cancelled'
        ? component
        : { ...component, state: null, nodes_running: 0, nodes_allocated: 0 },
    ),
  };
}

function timeFact(job: JobSnapshot, now: number): string | null {
  const limit = job.time_limit_s != null ? wallTime(job.time_limit_s * 1000) : null;
  // Relay stamps started_at when the operation starts; the job's clock runs only once it runs.
  const ran = job.phase === 'running' || job.phase === 'ending' || job.phase === 'ended';
  const started = ran && job.started_at ? Date.parse(job.started_at) : Number.NaN;
  if (Number.isNaN(started)) return limit;
  // Never subtract timestamps that came from different clocks (e.g. scheduler vs here).
  const startClock = job.clocks?.started_at?.clock;
  const endClock = job.ended_at ? job.clocks?.ended_at?.clock : 'here';
  if (startClock && endClock && startClock !== endClock) return limit;
  const end = job.ended_at ? Date.parse(job.ended_at) : now;
  let spent = Math.max(0, end - started);
  // The scheduler stops a job at its limit; a late or early stamp must not count past it.
  if (job.time_limit_s != null) spent = Math.min(spent, job.time_limit_s * 1000);
  const elapsed = wallTime(spent);
  return limit ? t`${elapsed} of ${limit}` : elapsed;
}

function clockLabel(clock?: JobClock | null, siteLabel?: string | null): string | undefined {
  if (!clock) return undefined;
  switch (clock.clock) {
    case 'here':
      return t`this computer's clock`;
    case 'scheduler': {
      const site = siteLabel?.trim() || clock.host?.trim();
      return site ? t`${site}'s scheduler clock` : t`scheduler's clock`;
    }
    case 'compute_node': {
      const host = clock.host?.trim();
      return host ? t`compute node's clock on ${host}` : t`compute node's clock`;
    }
    default:
      return clock.label?.trim() || undefined;
  }
}

const ISO_TIMESTAMP_RE =
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})\b/gu;
const CLOCK_JARGON_RE =
  /\s*(?:\(?\b(?:on\s+)?(?:this computer's|the\s+scheduler's|scheduler's|compute node's)\s+clock(?:\s+on\s+[\w.-]+)?\)?)/giu;
const PYTHON_TRACE_RE =
  /(?:Traceback \(most recent call last\):|\b(?:AttributeError|TypeError|ValueError|RuntimeError|KeyError|ImportError|ModuleNotFoundError|FileNotFoundError|PermissionError|OSError|NameError|IndexError|ZeroDivisionError|AssertionError)\s*:|\bat\s+(?:[A-Za-z]:\\|\/)[^\s:]+\.py:\d+)/u;

/** Format raw ISO timestamps locally and strip internal clock-source jargon from job prose. */
function cleanJobProse(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(ISO_TIMESTAMP_RE, (match) => {
      const parsed = Date.parse(match);
      return Number.isNaN(parsed) ? match : formatDateTime(match);
    })
    .replace(CLOCK_JARGON_RE, '')
    .replace(/\s+\./gu, '.')
    .replace(/\s{2,}/gu, ' ')
    .trim();
  return cleaned || undefined;
}

/** Split raw Python tracebacks / internal file:line errors out of user-facing failure prose. */
function splitJobErrorProse(text: string | undefined): { summary?: string; technical?: string } {
  const cleaned = cleanJobProse(text);
  if (!cleaned) return {};
  if (!PYTHON_TRACE_RE.test(cleaned)) return { summary: cleaned };
  // Keep any plain-language lead sentence before the traceback/exception, else use a clean fallback.
  const match = PYTHON_TRACE_RE.exec(cleaned);
  const before = match ? cleaned.slice(0, match.index).replace(/[:;\s-]+$/u, '').trim() : '';
  return {
    summary: before || t`Stopped with an error. Open technical details for the traceback.`,
    technical: cleaned,
  };
}

function summarizeErrorDetail(text: string): string {
  return splitJobErrorProse(text).summary ?? text;
}

/** A timestamp formatted cleanly in local time; clock provenance stays in the hover tooltip. */
export function ClockedTime({
  iso,
  clock,
  siteLabel,
  className,
}: {
  iso: string;
  clock?: JobClock | null;
  siteLabel?: string | null;
  className?: string;
}) {
  if (Number.isNaN(Date.parse(iso))) return null;
  const formatted = formatDateTime(iso);
  const label = clockLabel(clock, siteLabel);
  return (
    <span
      className={cn('inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5', className)}
      data-clock={clock?.clock ?? undefined}
      data-hint={label}
      data-slot="job-clocked-time"
    >
      <span className="font-mono text-foreground tabular-nums">{formatted}</span>
    </span>
  );
}

function validIso(iso: string | null | undefined): iso is string {
  return Boolean(iso && !Number.isNaN(Date.parse(iso)));
}

function healthStateLabel(state: string | null | undefined): string {
  switch (state) {
    case 'failing':
      return t`Failing`;
    case 'unseen':
      return t`Unseen`;
    case 'ok':
      return t`Healthy`;
    default:
      return state?.trim() || t`Degraded`;
  }
}

/** Service or job health notice with its state, message, and clock-labelled timestamps. */
function JobHealthNotice({ health }: { health: JobHealth }) {
  const failing = health.state === 'failing';
  const showSince = validIso(health.since);
  const showSeenAt = validIso(health.seen_at);
  return (
    <div
      className={cn(
        'flex min-w-0 items-start gap-2 rounded-md border px-2.5 py-2 text-meta',
        failing
          ? 'border-destructive/40 bg-destructive/5 text-destructive-text'
          : 'border-border/70 bg-muted/40 text-foreground',
      )}
      data-health-state={health.state ?? undefined}
      data-slot="job-health"
    >
      {failing ? (
        <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      ) : (
        <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium">
            {t`Health`}: {healthStateLabel(health.state)}
          </span>
          {health.message?.trim() ? (
            <span className="min-w-0 wrap-anywhere text-foreground/90">
              {health.message.trim()}
            </span>
          ) : null}
        </div>
        {showSince || showSeenAt ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
            {showSince ? (
              <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                <span>{t`Since`}</span>
                <ClockedTime clock={health.clock} iso={health.since!} />
              </span>
            ) : null}
            {showSeenAt ? (
              <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                <span>{t`Last seen`}</span>
                <ClockedTime clock={health.clock} iso={health.seen_at!} />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const STREAM_ORDER = ['stdout', 'stderr'];

function orderedOutputStreams(
  output: Record<string, JobEndOutputStream>,
): Array<[string, JobEndOutputStream]> {
  return Object.entries(output).sort(([a], [b]) => {
    const ai = STREAM_ORDER.indexOf(a);
    const bi = STREAM_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) {
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    }
    return a.localeCompare(b);
  });
}

function streamIsWhole(stream: JobEndOutputStream): boolean {
  return stream.head == null && (stream.from == null || stream.from === 0) && stream.text != null;
}

function streamFileName(streamName: string, streamPath: string): string {
  return streamPath.split(/[\\/]+/).at(-1) || `${streamName}.log`;
}

/** One-click full-file viewer for a failed job's stdout/stderr stream, using the shared FileViewerShell. */
function JobOutputFileDialog({
  job,
  streamName,
  stream,
  onClose,
}: {
  job: JobSnapshot;
  streamName: string;
  stream: JobEndOutputStream;
  onClose: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const whole = streamIsWhole(stream);
  const name = streamFileName(streamName, stream.path);
  const site = job.site?.label || job.site?.id;

  const pullQuery = useQuery({
    enabled: !whole && Boolean(job.operation_id),
    queryKey: queryKeys.key(
      'compute-jobs',
      settings.endpoint,
      'output',
      job.operation_id ?? '',
      stream.path,
    ),
    queryFn: async ({ signal }) => {
      const response = await repository.pullComputeJobResults(
        job.operation_id!,
        {
          site: job.site?.id ?? null,
          path: stream.path,
          job_id: job.job_id != null ? String(job.job_id) : null,
        },
        signal,
      );
      if (typeof response.content === 'string') return response.content;
      const structured = response.structured;
      if (structured && typeof structured.text === 'string') return structured.text;
      throw new Error(t`The full output file could not be read.`);
    },
    staleTime: 60_000,
    retry: false,
  });

  const text = whole ? (stream.text ?? '') : pullQuery.data;
  const pending = !whole && pullQuery.isPending;
  const error = !whole && pullQuery.isError ? pullQuery.error : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex h-[min(42rem,calc(100dvh-var(--app-banner-offset,0px)-2rem))] min-w-0 flex-col overflow-clip sm:max-w-3xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>{streamName}</DialogTitle>
          <DialogDescription>
            {site
              ? job.job_id != null
                ? t`${site}, job ${String(job.job_id)}`
                : site
              : t`Job output`}
          </DialogDescription>
        </DialogHeader>
        <p className="shrink-0 break-all font-mono text-xs text-muted-foreground">{stream.path}</p>
        {pending ? (
          <p className="text-meta text-muted-foreground" role="status">
            {t`Loading full output file…`}
          </p>
        ) : error || text === undefined ? (
          <div className="grid justify-items-start gap-2">
            <p className="text-meta text-destructive-text" role="alert">
              {error instanceof Error && error.message
                ? error.message
                : t`The full output file could not be loaded.`}
            </p>
            {!whole && job.operation_id ? (
              <Button onClick={() => void pullQuery.refetch()} size="sm" variant="outline">
                {t`Retry`}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
            <FileViewerShell
              source={{
                kind: 'provided',
                name,
                mediaType: 'text/plain',
                size: stream.size ?? undefined,
                origin: site ? t`Job output on ${site}` : t`Job output`,
                readBytes: async () => new TextEncoder().encode(text),
              }}
              tabs={[
                {
                  value: 'source',
                  label: name,
                  icon: FileIcon,
                  content: (
                    <Suspense fallback={<p role="status">{t`Loading file viewer…`}</p>}>
                      <FileReader content={text} name={name} view="source" />
                    </Suspense>
                  ),
                },
              ]}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One collapsible stdout/stderr stream block, collapsed by default. */
function JobOutputStreamBlock({
  job,
  name,
  stream,
  onOpenFull,
}: {
  job: JobSnapshot;
  name: string;
  stream: JobEndOutputStream;
  onOpenFull: () => void;
}) {
  const [open, setOpen] = useState(false);
  const hasHead = stream.head != null;
  const hasTail = stream.text != null;
  const omittedBytes =
    hasHead && stream.from != null && stream.head_to != null && stream.from > stream.head_to
      ? stream.from - stream.head_to
      : null;
  const canOpen = streamIsWhole(stream) || Boolean(job.operation_id);

  return (
    <Collapsible
      className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border/70 bg-muted/25"
      data-output-stream={name}
      data-slot="job-output-stream"
      onOpenChange={setOpen}
      open={open}
    >
      <div
        className={cn(
          'flex min-w-0 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 bg-muted/40 px-2.5 py-1 text-meta transition-colors hover:bg-muted/65',
          'has-[[data-slot=activity-disclosure]:focus-visible]:bg-hover has-[[data-slot=activity-disclosure]:focus-visible]:ring-[1.5px] has-[[data-slot=activity-disclosure]:focus-visible]:ring-ring has-[[data-slot=activity-disclosure]:focus-visible]:ring-inset',
          open && 'border-b border-border/60',
        )}
        data-slot="job-output-header"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a')) return;
          setOpen((was) => !was);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' && !open) {
            event.preventDefault();
            setOpen(true);
          } else if (event.key === 'ArrowLeft' && open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
      >
        <ActivityDisclosure
          asChildTrigger={(button) => <CollapsibleTrigger asChild>{button}</CollapsibleTrigger>}
          label={open ? t`Collapse ${name}` : t`Expand ${name}`}
          open={open}
        />
        <FileTextIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-mono font-medium text-foreground">{name}</span>
        {stream.size != null ? (
          <span className="text-muted-foreground tabular-nums">{formatBytes(stream.size)}</span>
        ) : null}
        {canOpen ? (
          <Button
            className="ml-auto h-auto p-0 text-meta font-medium text-accent-foreground underline decoration-primary/45 underline-offset-[3px]"
            data-slot="job-output-open"
            onClick={onOpenFull}
            variant="link"
          >
            {t`Open full file`}
          </Button>
        ) : null}
      </div>
      <CollapsibleContent>
        {hasHead ? (
          <div className="flex min-w-0 flex-col">
            <div className="px-2.5 pt-1.5 text-caption font-medium text-muted-foreground">
              {t`Head`}
            </div>
            <pre
              className="clio-scrollbar max-h-36 overflow-auto px-2.5 py-1.5 font-mono text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground"
              data-slot="job-output-head"
            >
              {stream.head}
            </pre>
            <div
              className="border-y border-dashed border-border/70 bg-muted/35 px-2.5 py-1 text-center text-caption text-muted-foreground tabular-nums"
              data-slot="job-output-omitted"
            >
              {omittedBytes != null
                ? t`${formatBytes(omittedBytes)} omitted`
                : t`Middle of file omitted`}
            </div>
            {hasTail ? (
              <>
                <div className="px-2.5 pt-1.5 text-caption font-medium text-muted-foreground">
                  {t`Tail`}
                </div>
                <pre
                  className="clio-scrollbar max-h-44 overflow-auto px-2.5 py-1.5 font-mono text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground"
                  data-slot="job-output-tail"
                >
                  {stream.text}
                </pre>
              </>
            ) : null}
          </div>
        ) : hasTail && stream.text ? (
          <pre
            className="clio-scrollbar max-h-56 overflow-auto px-2.5 py-1.5 font-mono text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground"
            data-slot="job-output-tail"
          >
            {stream.text}
          </pre>
        ) : (
          <p className="px-2.5 py-2 text-meta text-muted-foreground">{t`Empty`}</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Failed run stdout and stderr head/tail preview with one-click full-file open. */
function JobEndOutput({
  job,
  output,
}: {
  job: JobSnapshot;
  output: Record<string, JobEndOutputStream>;
}) {
  const [opened, setOpened] = useState<{ name: string; stream: JobEndOutputStream } | null>(null);
  const streams = orderedOutputStreams(output);
  if (!streams.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="job-end-output">
      {streams.map(([streamName, stream]) => (
        <JobOutputStreamBlock
          job={job}
          key={streamName}
          name={streamName}
          onOpenFull={() => setOpened({ name: streamName, stream })}
          stream={stream}
        />
      ))}
      {opened ? (
        <JobOutputFileDialog
          job={job}
          onClose={() => setOpened(null)}
          stream={opened.stream}
          streamName={opened.name}
        />
      ) : null}
    </div>
  );
}

/**
 * JARVIS's notes on its plan, shown as proposals: what it chose, what breaks if
 * that is wrong and the command that settles it. They never hold the job.
 */
function JobAdvisories({ advisories }: { advisories: JobAdvisory[] }) {
  return (
    <ul
      aria-label={t`JARVIS notes`}
      className="flex min-w-0 flex-col gap-1.5"
      data-slot="job-advisories"
    >
      {advisories.map((advisory, index) => {
        const remedy =
          advisory.remedy && advisory.issue_id
            ? advisory.remedy.replaceAll('<issue_id>', advisory.issue_id)
            : advisory.remedy;
        return (
          <li
            className="flex min-w-0 items-start gap-1.5 text-meta"
            data-advisory-kind={advisory.kind ?? undefined}
            data-slot="job-advisory"
            key={advisory.issue_id ?? index}
          >
            <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-info" />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-foreground">{advisory.message}</span>
              {advisory.consequence_if_wrong.length || remedy ? (
                <TechnicalDetails
                  className="flex flex-col items-start"
                  contentClassName="mt-1 flex flex-col gap-1.5 self-stretch"
                  summaryClassName="text-meta"
                  title={t`If this is wrong`}
                >
                  {advisory.consequence_if_wrong.map((consequence) => (
                    <p className="text-muted-foreground" key={consequence}>
                      {consequence}
                    </p>
                  ))}
                  {remedy ? (
                    <pre className="clio-scrollbar overflow-auto rounded-md bg-muted/50 p-2 font-mono whitespace-pre-wrap wrap-anywhere text-foreground">
                      {remedy}
                    </pre>
                  ) : null}
                </TechnicalDetails>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export interface JobCardProps {
  job: JobSnapshot;
  /** Job or package title from the owning tool row or run record; command stays on the node. */
  title?: string;
  /** What "Show details" opens when the snapshot has no script (the ask's own text). */
  fallback?: ReactNode;
  className?: string;
  /** Open the run this job belongs to: its record, with the log and what it asked. */
  onOpen?: () => void;
  /** Actions shown on hover beside the state, as on a run row (Retry). */
  actions?: ReactNode;
}

/**
 * A scheduler job drawn as its pipeline: the allocation's facts above a dashed
 * box, each component as a stack of its nodes, the couplings as arrows, and
 * the batch script one disclosure away. The same card is the planned job in an
 * ask, the running job in a transcript and a row in a job list.
 */
export function JobCard({
  job: reported,
  title,
  fallback,
  className,
  onOpen,
  actions,
}: JobCardProps) {
  const live = reported.phase === 'running' || reported.phase === 'ending';
  const limitEnd = live ? limitEndsAt(reported) : null;
  const now = useNow(live && Boolean(reported.started_at));
  const job = limitEnd !== null && now >= limitEnd ? pastLimit(reported, limitEnd) : reported;
  const time = timeFact(job, now);
  const nodesFact = jobNodesFact(job);
  const reservedCapacityFact = jobReservedCapacityFact(job);
  const coresFact = jobCoresFact(job);
  const requestedWorkloadFact = jobRequestedWorkloadFact(job);
  const chargeFact =
    job.phase !== 'planned' && job.charge
      ? formatJobChargeCost(
          job.charge,
          job.charge.exclusive ?? job.exclusive ?? false,
          job.charge.cores_claimed ?? job.cores ?? null,
        )
      : undefined;
  const site = job.site?.label || job.site?.id;
  const run = jobRunState(job);
  const name = jobTitle(job, title);
  const standIn = job.components.length ? undefined : withPlannedNode(job, name).components[0];
  const progress = stepPercent(job);
  const showStarted = validIso(job.started_at);
  const showEnded = validIso(job.ended_at);
  const showBoundEnded = validIso(job.bound_ended_at);
  const showHealth = Boolean(
    job.health &&
      ((job.health.state && job.health.state !== 'ok') ||
        job.health.message?.trim() ||
        validIso(job.health.since) ||
        validIso(job.health.seen_at)),
  );
  const isFailedRun =
    job.phase === 'ended' &&
    run?.state === 'failed';
  const endOutput = isFailedRun ? job.end?.output : null;
  const rawEndSentence = job.phase === 'ended' ? job.end?.sentence?.trim() || undefined : undefined;
  const endProse = splitJobErrorProse(rawEndSentence);
  const endSentence = endProse.summary;
  const endTechnical = endProse.technical;
  const startedMs = showStarted ? Date.parse(job.started_at!) : Number.NaN;
  const endedMs = showEnded ? Date.parse(job.ended_at!) : Number.NaN;
  // Cross-clock skew can stamp ended_at slightly before started_at; clamp display so a card
  // never claims the job ended before it started.
  const displayEndedIso =
    showEnded && !Number.isNaN(startedMs) && !Number.isNaN(endedMs) && endedMs < startedMs
      ? job.started_at!
      : job.ended_at;
  const displayComponents = job.components.map((component) =>
    reconciledComponent(component, run?.state),
  );
  const displayStandIn = standIn ? reconciledComponent(standIn, run?.state) : undefined;
  return (
    <section
      aria-label={site ? t`Job on ${site}` : t`Job`}
      className={cn('group/job @container/job flex min-w-0 flex-col gap-2 text-menu', className)}
      data-job-operation={job.operation_id}
      data-job-phase={job.phase}
      data-job-revision={job.revision}
      data-slot="job-card"
    >
      {/* A planned job has no state yet; the ask that carries it names it. */}
      {run ? (
        <div className="flex min-w-0 items-start gap-2" data-slot="job-head">
          <RunStatusMark cancelRequested={false} className="mt-[3px]" row={{ state: run.state }} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate font-medium text-foreground">{name}</span>
            {run.detail ? (
              <span
                className={cn(
                  'text-meta wrap-anywhere text-muted-foreground',
                  run.state === 'failed' && 'text-destructive-text',
                )}
                data-slot="job-state-detail"
              >
                {run.detail}
              </span>
            ) : null}
          </div>
          <span
            className="shrink-0 text-caption whitespace-nowrap text-muted-foreground tabular-nums"
            data-job-state={run.state}
            data-slot="job-status"
          >
            <RunStateWord
              duration={(() => {
                if (job.duration_s != null && Number.isFinite(job.duration_s)) {
                  return formatDuration(job.duration_s * 1000, 'short');
                }
                if (job.started_at && job.ended_at) {
                  const startMs = Date.parse(job.started_at);
                  const endMs = Date.parse(job.ended_at);
                  if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
                    return formatDuration(endMs - startMs, 'short');
                  }
                }
                return undefined;
              })()}
              row={{
                state: run.state,
                createdAt: job.started_at ?? undefined,
                terminalAt: job.ended_at ?? undefined,
                host: site ?? '',
                source: 'mcp_task',
                jobOutcome: job.outcome ?? undefined,
              }}
              stateLabel={runStateLabel(
                { state: run.state, jobOutcome: job.outcome ?? undefined },
                false,
              )}
            />
          </span>
          {actions ? (
            <span
              className="-my-0.5 flex shrink-0 items-center opacity-0 group-focus-within/job:opacity-100 group-hover/job:opacity-100 pointer-coarse:opacity-100"
              data-slot="job-actions"
            >
              {actions}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-meta">
        {site ? <Fact label={t`Site`} value={site} /> : null}
        {job.partition || job.scheduler ? (
          <Fact label={t`Partition`} value={job.partition || <SiteDefault />} />
        ) : null}
        {job.account || job.scheduler ? (
          <Fact label={t`Account`} value={job.account || <SiteDefault />} />
        ) : null}
        {nodesFact ? <Fact label={t`Nodes`} value={nodesFact} /> : null}
        {reservedCapacityFact ? (
          <Fact label={t`Reserved capacity`} value={reservedCapacityFact} />
        ) : null}
        {coresFact ? <Fact label={t`Cores`} value={coresFact} /> : null}
        {requestedWorkloadFact ? (
          <Fact label={t`Requested workload`} value={requestedWorkloadFact} />
        ) : null}
        {time ? (
          <Fact label={t({ message: 'Time', context: 'job wall time' })} value={time} />
        ) : null}
        {chargeFact ? <Fact label={t`Charge`} value={chargeFact} /> : null}
        {job.job_id != null ? <Fact label={t`Job`} value={String(job.job_id)} /> : null}
        {job.phase === 'queued' && job.queue?.starts_in_s != null ? (
          <Fact label={t`Starts in`} value={wallTime(job.queue.starts_in_s * 1000)} />
        ) : null}
        {onOpen ? (
          <Button
            className="ml-auto h-auto p-0 text-meta font-medium text-accent-foreground underline decoration-primary/45 underline-offset-[3px]"
            data-slot="job-open-run"
            onClick={onOpen}
            variant="link"
          >
            {t`Open run`}
          </Button>
        ) : null}
      </div>
      {displayComponents.length === 1 && !job.couplings.length && displayComponents[0] ? (
        <div
          className="flex min-w-0 justify-center rounded-lg border border-border/60 bg-muted/20 px-4 py-3"
          data-slot="job-pipeline"
          data-single=""
        >
          <ComponentBlock component={displayComponents[0]} phase={job.phase} placed={false} />
        </div>
      ) : displayComponents.length ? (
        <div
          className="flex min-w-0 flex-wrap items-start justify-center gap-3 rounded-lg border border-dashed border-foreground/35 px-3 py-3 @max-[420px]/job:flex-col @max-[420px]/job:items-center"
          data-slot="job-pipeline"
        >
          {orderedComponents({ ...job, components: displayComponents }).map(
            ({ component, coupling }) => (
              <Fragment key={component.id}>
                {coupling !== undefined ? <CouplingArrow coupling={coupling} /> : null}
                <ComponentBlock
                  component={component}
                  phase={job.phase}
                  placed={displayComponents.length > 1}
                />
              </Fragment>
            ),
          )}
        </div>
      ) : (
        // A job that names no components yet still draws the node it takes (an install, the
        // package on its node); the head names it, and its current step follows.
        <>
          {displayStandIn ? (
            <div
              className="flex min-w-0 justify-center rounded-lg border border-border/60 bg-muted/20 px-4 py-3"
              data-slot="job-pipeline"
              data-single=""
              data-stand-in=""
            >
              <ComponentBlock
                component={displayStandIn}
                named={!run}
                phase={job.phase}
                placed={false}
              />
            </div>
          ) : null}
          {job.step ? (
            <div className="flex min-w-0 flex-col gap-1.5" data-slot="job-step">
              <p className="min-w-0 wrap-anywhere text-foreground">
                <span className="mr-1.5 text-meta text-muted-foreground">{t`Current step`}</span>
                {job.step}
              </p>
              {progress ? (
                <span className="flex min-w-0 items-center gap-2">
                  <RunProgressBar className="flex-1" percent={progress.percent} />
                  {progress.counted ? (
                    <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                      {progress.counted}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {job.submitted_at || showStarted || showEnded || showBoundEnded ? (
        <div
          className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-meta"
          data-slot="job-clocks"
        >
          {job.submitted_at ? (
            <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="text-muted-foreground">{t`Submitted`}</span>
              <ClockedTime
                clock={job.clocks?.submitted_at}
                iso={job.submitted_at}
                siteLabel={site}
              />
            </span>
          ) : null}
          {showStarted ? (
            <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="text-muted-foreground">{t`Started`}</span>
              <ClockedTime
                clock={job.clocks?.started_at}
                iso={job.started_at!}
                siteLabel={site}
              />
            </span>
          ) : null}
          {showEnded && displayEndedIso ? (
            <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="text-muted-foreground">{t`Ended`}</span>
              <ClockedTime
                clock={job.clocks?.ended_at}
                iso={displayEndedIso}
                siteLabel={site}
              />
            </span>
          ) : null}
          {showBoundEnded ? (
            <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="text-muted-foreground">{t`Bound job ended`}</span>
              <ClockedTime
                clock={job.clocks?.bound_ended_at}
                iso={job.bound_ended_at!}
                siteLabel={site}
              />
            </span>
          ) : null}
        </div>
      ) : null}
      {showHealth && job.health ? <JobHealthNotice health={job.health} /> : null}
      {endSentence ? (
        <p
          className={cn(
            'min-w-0 text-meta leading-relaxed wrap-anywhere',
            isFailedRun ? 'text-destructive-text' : 'text-muted-foreground',
          )}
          data-slot="job-end-summary"
        >
          {endSentence}
        </p>
      ) : null}
      {endTechnical ? (
        <TechnicalDetails
          className="flex flex-col items-start"
          contentClassName="mt-1.5 self-stretch"
          summaryClassName="text-meta"
          title={t`Error details`}
        >
          <pre
            className="clio-scrollbar max-h-56 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-caption whitespace-pre-wrap wrap-anywhere text-foreground"
            data-slot="job-end-technical"
          >
            {endTechnical}
          </pre>
        </TechnicalDetails>
      ) : null}
      {endOutput ? <JobEndOutput job={job} output={endOutput} /> : null}
      {job.advisories.length ? <JobAdvisories advisories={job.advisories} /> : null}
      {job.script?.text || fallback ? (
        <TechnicalDetails
          className="flex flex-col items-start"
          contentClassName="mt-2 self-stretch"
          summaryClassName="text-meta"
          title={job.script?.text ? t`See script` : t`Show details`}
        >
          {job.script?.text ? (
            <pre
              className="clio-scrollbar max-h-72 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-meta whitespace-pre text-foreground"
              data-slot="job-script"
            >
              {job.script.text}
            </pre>
          ) : (
            fallback
          )}
        </TechnicalDetails>
      ) : null}
    </section>
  );
}
