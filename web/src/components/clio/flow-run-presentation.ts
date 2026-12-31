import {
  operationalRunStateSchema,
  type AgentTaskRecord,
  type FlowCall,
  type FlowCallTurn,
  type FlowEvent,
  type FlowRun,
  type WorkflowStep,
} from '@clio/core/v3';
import { editOrigin } from './flow-run-edits';
import type { ClioStatusValue } from '@clio/view-kit/react/status';
import { ph, plural, t } from '@lingui/core/macro';

/**
 * How a step reads in a diagram: the class Pele draws it with and the word its
 * label carries. The word is always written, so the state never rests on color.
 */
export type FlowTone =
  | 'done'
  | 'partial'
  | 'blocked'
  | 'running'
  | 'waiting'
  | 'failed'
  | 'cancelled'
  | 'proposed'
  | 'unknown';

export interface FlowState {
  value: ClioStatusValue;
  /** The chip label, e.g. "Completed". */
  label: string;
  /** The lower-case word a diagram label carries, e.g. "done". */
  word: string;
  tone: FlowTone;
}

interface WorkflowReplacementMap {
  /** Original step id -> stall reason from `step_failed` (e.g. `'step_timeout'`). */
  failedStall: Map<string, string>;
  /** Original step id -> replacement step id (from `step_added` with `repairing`). */
  replacedBy: Map<string, string>;
  /** Replacement step id -> `{ original, editor }` (from `step_added` with `repairing`). */
  replaces: Map<string, { original: string; editor: string }>;
}

function workflowReplacements(events: readonly FlowEvent[] | undefined): WorkflowReplacementMap {
  const failedStall = new Map<string, string>();
  const replacedBy = new Map<string, string>();
  const replaces = new Map<string, { original: string; editor: string }>();
  if (!events?.length) return { failedStall, replacedBy, replaces };

  for (const event of events) {
    const step = typeof event.step === 'string' ? event.step.trim() : '';
    if (!step) continue;
    if (event.event === 'step_failed') {
      const stall = typeof event.stall === 'string' ? event.stall.trim() : '';
      if (stall) failedStall.set(step, stall);
    } else if (event.event === 'step_added') {
      const repairing = typeof event.repairing === 'string' ? event.repairing.trim() : '';
      if (!repairing) continue;
      const rawBy = typeof event.by === 'string' ? event.by.trim() : '';
      const editor = editOrigin(rawBy);
      replacedBy.set(repairing, step);
      replaces.set(step, { original: repairing, editor });
    }
  }
  return { failedStall, replacedBy, replaces };
}

/** A run's overall state with its text label: straight from `run.status` (`content["status"]`). */
export function flowRunStatus(
  run: Pick<FlowRun, 'status' | 'outcome'> & {
    calls?: FlowRun['calls'];
    events?: FlowRun['events'];
    view?: FlowRun['view'];
  },
  _rows?: readonly { status: FlowState; muted?: boolean; replacedBy?: string }[],
): {
  value: ClioStatusValue;
  label: string;
} {
  if (run.status === 'running') return { value: 'running', label: t`Running` };
  if (run.status === 'completed') return { value: 'completed', label: t`Completed` };
  if (run.status === 'flow_stall')
    return run.outcome?.stall === 'research_blocked'
      ? { value: 'failed', label: t`Blocked` }
      : { value: 'failed', label: t`Stalled` };
  if (run.status === 'task_state_uncertain')
    return { value: 'task_state_uncertain', label: t`Needs inspection` };
  if (run.status === 'cancelled') return { value: 'cancelled', label: t`Cancelled` };
  return { value: 'failed', label: t`Stopped: ${ph({ status: run.status.replaceAll('_', ' ') })}` };
}

/**
 * A flow task's terminal state with its text label, or `undefined` while the task
 * has not settled. Used when the task has no flow checkpoint to read the run from.
 */
export function settledTaskStatus(
  task: Pick<AgentTaskRecord, 'status' | 'live_state'>,
): { value: ClioStatusValue; label: string } | undefined {
  const state = operationalRunStateSchema.parse(task.live_state || task.status);
  switch (state) {
    case 'completed':
      return { value: state, label: t`Completed` };
    case 'failed':
      return { value: state, label: t`Failed` };
    case 'cancelled':
      return { value: state, label: t`Cancelled` };
    case 'interrupted':
      return { value: state, label: t`Interrupted` };
    case 'stopped':
      return { value: state, label: t`Stopped` };
    default:
      return undefined;
  }
}

/** Whether an empty task list is an unrecorded history rather than a live prelaunch state. */
export function flowTaskHistoryUnavailable(
  run: Pick<FlowRun, 'status' | 'outcome'>,
  taskCount: number,
): boolean {
  if (taskCount !== 0) return false;
  const status = flowRunStatus(run).value;
  return status !== 'running' && status !== 'completed' && status !== 'cancelled';
}

/**
 * A workflow step's state, always with its text label. A step the workflow
 * skipped because a step it waits on failed is reported as skipped, not as
 * cancelled by someone.
 */
export function workflowStepStatus(
  step: Pick<WorkflowStep, 'status'>,
  skipped = false,
  stall?: string,
): FlowState {
  if (step.status === 'timed_out' || (step.status === 'failed' && stall === 'step_timeout')) {
    return {
      value: 'failed',
      label: t`Timed out`,
      word: t({ message: 'timed out', context: 'flow step state' }),
      tone: 'failed',
    };
  }
  switch (step.status) {
    case 'pending':
      return {
        value: 'queued',
        label: t`Waiting`,
        word: t({ message: 'waiting', context: 'flow step state' }),
        tone: 'waiting',
      };
    case 'running':
      return {
        value: 'running',
        label: t`Running`,
        word: t({ message: 'running', context: 'flow step state' }),
        tone: 'running',
      };
    case 'completed':
      return {
        value: 'completed',
        label: t`Completed`,
        word: t({ message: 'done', context: 'flow step state' }),
        tone: 'done',
      };
    case 'failed':
      return {
        value: 'failed',
        label: t`Failed`,
        word: t({ message: 'failed', context: 'flow step state' }),
        tone: 'failed',
      };
    case 'cancelled':
      return skipped
        ? {
            value: 'cancelled',
            label: t`Skipped`,
            word: t({ message: 'skipped', context: 'flow step state' }),
            tone: 'cancelled',
          }
        : {
            value: 'cancelled',
            label: t`Cancelled`,
            word: t({ message: 'cancelled', context: 'flow step state' }),
            tone: 'cancelled',
          };
    default:
      return {
        value: 'unknown',
        label: t`State not recognized`,
        word: t({ message: 'state unknown', context: 'flow step state' }),
        tone: 'unknown',
      };
  }
}

/** A flow call's task state with its text label; a state this client does not know is spelled out. */
export function flowCallStatus(status: string, outcome?: string, stall?: string): FlowState {
  const normalizedOutcome = outcome?.trim().toLowerCase();
  if (status === 'timed_out' || (status === 'failed' && stall === 'step_timeout')) {
    return {
      value: 'failed',
      label: t`Timed out`,
      word: t({ message: 'timed out', context: 'flow step state' }),
      tone: 'failed',
    };
  }
  if (status === 'completed' || status === 'returned') {
    if (normalizedOutcome === 'partial') {
      return {
        value: 'waiting_user',
        label: t`Partial`,
        word: t({ message: 'partial', context: 'flow step state' }),
        tone: 'partial',
      };
    }
    if (normalizedOutcome === 'blocked') {
      return {
        value: 'waiting_user',
        label: t`Blocked`,
        word: t({ message: 'blocked', context: 'flow step state' }),
        tone: 'blocked',
      };
    }
    if (normalizedOutcome === 'failed') {
      return {
        value: 'failed',
        label: t`Failed`,
        word: t({ message: 'failed', context: 'flow step state' }),
        tone: 'failed',
      };
    }
  }
  switch (status) {
    case 'returned_after_stop':
      return {
        value: 'completed',
        label: t`Returned after flow stopped`,
        word: t({ message: 'returned after stop', context: 'flow step state' }),
        tone: 'done',
      };
    case 'unknown':
      return {
        value: 'unknown',
        label: t`Not confirmed`,
        word: t({ message: 'not confirmed', context: 'flow step state' }),
        tone: 'unknown',
      };
    case 'returned':
      return {
        value: 'completed',
        label: t`Returned`,
        word: t({ message: 'returned', context: 'flow step state' }),
        tone: 'done',
      };
    case 'not_run':
    case 'not_accepted':
      return {
        value: 'cancelled',
        label: t`Did not run`,
        word: t({ message: 'did not run', context: 'flow step state' }),
        tone: 'cancelled',
      };
    case 'rejected':
      return {
        value: 'waiting_user',
        label: t`Open issues`,
        word: t({ message: 'open issues', context: 'flow step state' }),
        tone: 'partial',
      };
    case 'output_rejected':
      return {
        value: 'completed',
        label: t`Completed`,
        word: t({ message: 'done', context: 'flow step state' }),
        tone: 'done',
      };
    case 'dispatching':
    case 'accepted':
      return {
        value: 'running',
        label: t`Started`,
        word: t({ message: 'started', context: 'flow step state' }),
        tone: 'running',
      };
    case 'awaiting_input':
      return {
        value: 'waiting_user',
        label: t`Awaiting input`,
        word: t({ message: 'awaiting input', context: 'flow step state' }),
        tone: 'waiting',
      };
    case 'pending':
    case 'queued':
      return {
        value: 'queued',
        label: t`Waiting`,
        word: t({ message: 'waiting', context: 'flow step state' }),
        tone: 'waiting',
      };
    case 'running':
      return {
        value: 'running',
        label: t`Running`,
        word: t({ message: 'running', context: 'flow step state' }),
        tone: 'running',
      };
    case 'completed':
      return {
        value: 'completed',
        label: t`Completed`,
        word: t({ message: 'done', context: 'flow step state' }),
        tone: 'done',
      };
    case 'failed':
      return {
        value: 'failed',
        label: t`Failed`,
        word: t({ message: 'failed', context: 'flow step state' }),
        tone: 'failed',
      };
    case 'cancelled':
      return {
        value: 'cancelled',
        label: t`Cancelled`,
        word: t({ message: 'cancelled', context: 'flow step state' }),
        tone: 'cancelled',
      };
    case 'task_state_uncertain':
      return {
        value: 'task_state_uncertain',
        label: t`Needs inspection`,
        word: t({ message: 'needs inspection', context: 'flow step state' }),
        tone: 'failed',
      };
    case '':
      return {
        value: 'unknown',
        label: t`Not reported`,
        word: t({ message: 'not reported', context: 'flow step state' }),
        tone: 'unknown',
      };
    default: {
      const label = status.replaceAll('_', ' ');
      return { value: 'unknown', label, word: label, tone: 'unknown' };
    }
  }
}

const PROPOSED: FlowState = {
  value: 'waiting_user',
  label: t`Awaiting approval`,
  word: t({ message: 'awaiting approval', context: 'flow step state' }),
  tone: 'proposed',
};

/** How the session's own agent reads as a call's target. */
export const THIS_AGENT = t`this agent`;

/** Who a call runs: the session's own agent reads as "this agent". */
export function flowTargetLabel(target: string, agentRef: string): string {
  if (!target) return t`Target not reported`;
  return target === 'self' || (agentRef !== '' && target === agentRef) ? THIS_AGENT : target;
}

/** One step of a workflow as the transcript card, the panel and the diagram present it. */
export interface FlowStep {
  id: string;
  target: string;
  targetLabel: string;
  /** The instructions the agent wrote for this step (text or an object). */
  input: unknown;
  /** The step's output or answer when recorded on the flow run. */
  output?: unknown;
  after: string[];
  status: FlowState;
  /** The task that runs it, once it started. */
  handle?: string;
  /** The child session backing this step, when recorded directly on the flow run. */
  childSessionId?: string;
  /** `flow` when the step runs another flow, `editor` when it may edit the workflow, `tool` when it invokes a tool directly. */
  kind: 'agent' | 'flow' | 'editor' | 'proposal' | 'action' | 'tool';
  /** The limit of the gather that started this step's call; 0 or absent for none. */
  gatherLimit?: number;
  label?: string;
  /** The editor that added this step while the workflow ran. */
  addedBy?: string;
  /** The reason an editor gave for adding or proposing it. */
  note?: string;
  /** How many times it ran. */
  attempts: number;
  /** Ordered follow-up turns sent to the same child conversation (`ctx.follow_up`). */
  turns?: FlowCallTurn[];
  /** True for an original step that was replaced by an editor's step (drawn muted). */
  muted?: boolean;
  /** Replacement step id when an editor added a step for this failed/timed-out step. */
  replacedBy?: string;
  /** Replacement step display label, when different from its id. */
  replacedByLabel?: string;
  /** Original step id when this step was added by an editor for a prior step. */
  replacesOriginal?: string;
  /** Original step display label, when different from its id. */
  replacesOriginalLabel?: string;
  /** The question this step was given (a research direction), when the flow recorded one. */
  asked?: string;
  /** A fork: the step it is a copy of, drawn beside it (`<step>~<n>`). */
  forkOf?: string;
  /** The forks of the steps this one waits on: its wait covers them too. */
  alsoWaitsOn?: string[];
}

/** Secondary status line for a replaced original step or the step added for it. */
export function flowStepSubtext(
  step: Pick<
    FlowStep,
    'replacedBy' | 'replacedByLabel' | 'replacesOriginal' | 'replacesOriginalLabel' | 'addedBy'
  >,
): string | undefined {
  if (step.replacedBy) {
    const replacement = step.replacedByLabel || step.replacedBy;
    return t`Replaced by ${ph({ replacement })}`;
  }
  if (step.replacesOriginal) {
    const original = step.replacesOriginalLabel || step.replacesOriginal;
    const editor = step.addedBy ? editOrigin(step.addedBy) : '';
    if (editor && editor !== step.replacesOriginal) {
      return t`Added by ${ph({ editor })} for ${ph({ original })}`;
    }
    return t`Added for ${ph({ original })}`;
  }
  return undefined;
}

/**
 * Extract the explicit `key=...` token from a flow execution row's invocation
 * (or a planned direction id `planned:key=...`), matching clio-agent's
 * `execution_view.py` site projection. Returns `undefined` when no explicit key
 * was declared by the flow.
 */
function executionInvocationKey(row: { id: string; invocation?: string }): string | undefined {
  const invocation = row.invocation ?? '';
  if (invocation) {
    const first = invocation.indexOf(':');
    const second = first >= 0 ? invocation.indexOf(':', first + 1) : -1;
    if (second >= 0) {
      const rest = invocation.slice(second + 1);
      const last = rest.lastIndexOf(':');
      const prev = last > 0 ? rest.lastIndexOf(':', last - 1) : -1;
      const site = prev > 0 ? rest.slice(0, prev) : '';
      if (site.startsWith('key=')) return site.slice(4);
    }
  }
  if (row.id.startsWith('planned:key=')) {
    return row.id.slice('planned:key='.length);
  }
  return undefined;
}

/**
 * Split an explicit invocation key into its stage prefix and lane/direction scope
 * (e.g. `research:d1` -> `{ prefix: 'research', scope: 'd1' }`,
 * `verify:1:d1` -> `{ prefix: 'verify:1', scope: 'd1' }`).
 */
function splitKeyScope(key: string | undefined): { prefix: string; scope: string } | undefined {
  if (!key) return undefined;
  const sep = key.lastIndexOf(':');
  if (sep <= 0 || sep >= key.length - 1) return undefined;
  const prefix = key.slice(0, sep);
  const scope = key.slice(sep + 1);
  if (!prefix || !scope) return undefined;
  return { prefix, scope };
}

/**
 * Derive real per-step dependencies for `execution[]` rows when `/flow` already
 * carries explicit direction/lane keys (e.g. `key=research:<dir>` followed by
 * `key=verify:<round>:<dir>`). Never guesses: a step's batch `after` is narrowed
 * only when every parent in `after` shares an explicit stage prefix with distinct
 * lane scopes and the step's own key scope uniquely matches one of those parents.
 *
 * When a sibling in the previous stage has no matched consumer in the narrowed
 * stage (for example, a failed researcher that got no verifier), that unconsumed
 * sibling is forwarded to downstream steps that wait on the narrowed stage so it
 * still joins cleanly at the next coordinator/merge step.
 */
function resolveExecutionAfter(
  rows: readonly { id: string; invocation?: string; after: readonly string[] }[],
): Map<string, string[]> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const scopes = new Map(rows.map((row) => [row.id, splitKeyScope(executionInvocationKey(row))]));
  const resolved = new Map<string, string[]>(rows.map((row) => [row.id, [...row.after]]));

  // Track batch parent sets whose consumers were narrowed, so unconsumed siblings can be forwarded.
  const narrowedGroups = new Map<
    string,
    { parents: string[]; matchedParents: Set<string>; consumers: Set<string> }
  >();

  for (const row of rows) {
    if (row.after.length <= 1) continue;
    const rowScope = scopes.get(row.id);
    if (!rowScope) continue;

    // Require every parent in this batch to carry an explicit key under one shared prefix
    // with distinct non-empty lane scopes — never guess when keys are absent or ambiguous.
    let sharedPrefix: string | undefined;
    const parentByScope = new Map<string, string>();
    let parentsValid = true;
    for (const parentId of row.after) {
      if (!byId.has(parentId)) {
        parentsValid = false;
        break;
      }
      const parentScope = scopes.get(parentId);
      if (!parentScope) {
        parentsValid = false;
        break;
      }
      if (sharedPrefix === undefined) sharedPrefix = parentScope.prefix;
      else if (sharedPrefix !== parentScope.prefix) {
        parentsValid = false;
        break;
      }
      if (parentByScope.has(parentScope.scope)) {
        parentsValid = false;
        break;
      }
      parentByScope.set(parentScope.scope, parentId);
    }
    if (!parentsValid || !sharedPrefix) continue;

    const matchedParent = parentByScope.get(rowScope.scope);
    if (!matchedParent) continue;

    resolved.set(row.id, [matchedParent]);
    const groupKey = [...row.after].sort().join('\0');
    let group = narrowedGroups.get(groupKey);
    if (!group) {
      group = {
        parents: [...row.after],
        matchedParents: new Set(),
        consumers: new Set(),
      };
      narrowedGroups.set(groupKey, group);
    }
    group.matchedParents.add(matchedParent);
    group.consumers.add(row.id);
  }

  // Forward any unconsumed parent from a narrowed batch (e.g. a failed direction without a check)
  // onto downstream steps that wait on the narrowed consumers so both lanes still join together.
  for (const group of narrowedGroups.values()) {
    const unconsumed = group.parents.filter((parentId) => !group.matchedParents.has(parentId));
    if (unconsumed.length === 0) continue;
    for (const row of rows) {
      if (group.consumers.has(row.id)) continue;
      const currentAfter = resolved.get(row.id)!;
      if (!currentAfter.some((parentId) => group.consumers.has(parentId))) continue;
      for (const orphan of unconsumed) {
        if (!currentAfter.includes(orphan)) currentAfter.push(orphan);
      }
    }
  }

  return resolved;
}

function normalizeOptionalId(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function hasExplicitPayload(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function firstExplicitPayload(...values: unknown[]): unknown {
  for (const value of values) {
    if (hasExplicitPayload(value)) return value;
  }
  return undefined;
}

function groupCallsByInvocation(
  calls: readonly FlowCall[],
): ReadonlyMap<string, readonly FlowCall[]> {
  const grouped = new Map<string, FlowCall[]>();
  for (const call of calls) {
    const invocation = normalizeOptionalId(call.invocation);
    if (!invocation) continue;
    const bucket = grouped.get(invocation);
    if (bucket) bucket.push(call);
    else grouped.set(invocation, [call]);
  }
  return grouped;
}

/**
 * Find the single `run.calls` record matching a workflow step/execution row.
 * Never borrows across mismatched non-empty handles (keeping Agent `_step`
 * handle-mismatch suppression fail-closed), while preserving matching-handle
 * lookups and unambiguous missing-handle lookups.
 */
function resolveMatchingFlowCall(
  callsByInvocation: ReadonlyMap<string, readonly FlowCall[]>,
  invocation: string | null | undefined,
  stepHandle: string | null | undefined,
): FlowCall | undefined {
  const normalizedInvocation = normalizeOptionalId(invocation);
  if (!normalizedInvocation) return undefined;
  const candidates = callsByInvocation.get(normalizedInvocation);
  if (!candidates?.length) return undefined;

  const normalizedStepHandle = normalizeOptionalId(stepHandle);
  if (!normalizedStepHandle) {
    return candidates.length === 1 ? candidates[0] : undefined;
  }

  const exact = candidates.filter(
    (call) => normalizeOptionalId(call.handle) === normalizedStepHandle,
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;

  if (candidates.length !== 1) return undefined;
  const sole = candidates[0]!;
  if (normalizeOptionalId(sole.handle)) return undefined;
  const turnHandles = (sole.turns ?? [])
    .map((entry) => normalizeOptionalId(entry.handle))
    .filter((handle): handle is string => Boolean(handle));
  if (turnHandles.length > 0 && !turnHandles.includes(normalizedStepHandle)) {
    return undefined;
  }
  return sole;
}

/**
 * Preserve per-turn identity (`run_id`, `output_run_id`) and direct payloads
 * when a workflow execution/view row and its underlying `calls[]` record both
 * carry `turns`. Only merges when a single unambiguous entry matches by
 * `(turn, invocation)` or by unique `turn` when invocation is absent, without
 * contradicting handle or run-ID identity.
 */
function mergeFlowCallTurns(
  primary: readonly FlowCallTurn[] | undefined,
  fallback: readonly FlowCallTurn[] | undefined,
): FlowCallTurn[] | undefined {
  if (!primary?.length) return fallback?.length ? [...fallback] : undefined;
  if (!fallback?.length) return [...primary];

  return primary.map((entry) => {
    const entryHandle = normalizeOptionalId(entry.handle);
    const entryRunId = normalizeOptionalId(entry.run_id);
    const entryOutputRunId = normalizeOptionalId(entry.output_run_id);
    const hasInvocation = entry.invocation.trim().length > 0;
    const exactMatches = hasInvocation
      ? fallback.filter(
          (candidate) =>
            candidate.turn === entry.turn && candidate.invocation === entry.invocation,
        )
      : [];
    const fallbackMatches =
      exactMatches.length > 0
        ? exactMatches
        : fallback.filter(
            (candidate) =>
              candidate.turn === entry.turn &&
              (!hasInvocation || candidate.invocation.trim().length === 0),
          );
    if (fallbackMatches.length !== 1) return entry;
    const match = fallbackMatches[0]!;
    const matchHandle = normalizeOptionalId(match.handle);
    const matchRunId = normalizeOptionalId(match.run_id);
    const matchOutputRunId = normalizeOptionalId(match.output_run_id);
    if (entryHandle && matchHandle && entryHandle !== matchHandle) return entry;
    if (entryRunId && matchRunId && entryRunId !== matchRunId) return entry;
    if (entryOutputRunId && matchOutputRunId && entryOutputRunId !== matchOutputRunId) return entry;
    const mergedRunId = entryRunId ?? matchRunId;
    const mergedOutputRunId = entryOutputRunId ?? matchOutputRunId;
    return {
      ...entry,
      ...(mergedRunId ? { run_id: mergedRunId } : {}),
      ...(mergedOutputRunId ? { output_run_id: mergedOutputRunId } : {}),
      ...(!hasExplicitPayload(entry.input) && hasExplicitPayload(match.input)
        ? { input: match.input }
        : {}),
      ...(!hasExplicitPayload(entry.output) && hasExplicitPayload(match.output)
        ? { output: match.output }
        : {}),
      ...(!hasExplicitPayload(entry.answer) && hasExplicitPayload(match.answer)
        ? { answer: match.answer }
        : {}),
    };
  });
}

/** The workflow's steps, in workflow order, then the proposals still waiting for approval. */
export function workflowSteps(run: FlowRun, agentRef: string): FlowStep[] {
  const replacements = workflowReplacements(run.events);
  const singleEditor =
    run.view?.editors.length === 1 ? flowTargetLabel(run.view.editors[0]!, agentRef) : '';
  const callsByInvocation = groupCallsByInvocation(run.calls);

  if (run.execution?.length) {
    const rows = run.execution;
    const resolvedAfter = resolveExecutionAfter(rows);
    const seen = new Map<string, number>();
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(row.label, (totals.get(row.label) ?? 0) + 1);
    const displayLabels = new Map<string, string>();
    const rowLabels: string[] = [];
    for (const row of rows) {
      const count = (seen.get(row.label) ?? 0) + 1;
      seen.set(row.label, count);
      const repeated = (totals.get(row.label) ?? 0) > 1;
      const label = repeated ? `${row.label} ${count}` : row.label;
      displayLabels.set(row.id, label);
      rowLabels.push(label);
    }
    return rows.map((row, index): FlowStep => {
      const label = rowLabels[index]!;
      const call = resolveMatchingFlowCall(callsByInvocation, row.invocation, row.handle);
      const stall = replacements.failedStall.get(row.id);
      const replacementId = row.replaced_by || replacements.replacedBy.get(row.id);
      const replacesFromEvent = replacements.replaces.get(row.id);
      const replaces =
        replacesFromEvent ??
        (row.replaces
          ? { original: row.replaces, editor: row.added_by ?? '' }
          : undefined);
      const baseStatus = flowCallStatus(row.status, row.outcome ?? call?.outcome, stall);
      const attempts = row.status === 'not_run' ? 0 : 1;
      const stepInput = firstExplicitPayload(row.input, call?.input);
      const stepOutput = firstExplicitPayload(row.output, row.answer, call?.output, call?.answer);
      const childSessionId = row.child_session_id ?? call?.child_session_id ?? undefined;
      const stepTurns = mergeFlowCallTurns(row.turns, call?.turns);
      const editorName =
        (row.added_by && row.added_by !== replaces?.original ? row.added_by : '') ||
        (replaces && replaces.editor && replaces.editor !== replaces.original
          ? replaces.editor
          : replaces
            ? singleEditor
            : '');
      return {
        id: row.id,
        label,
        target: row.target,
        targetLabel: row.target ? flowTargetLabel(row.target, agentRef) : '',
        input: stepInput,
        ...(stepOutput !== undefined ? { output: stepOutput } : {}),
        after: resolvedAfter.get(row.id) ?? row.after,
        status: baseStatus,
        ...(row.handle ? { handle: row.handle } : {}),
        ...(childSessionId ? { childSessionId } : {}),
        kind:
          row.kind === 'flow'
            ? 'flow'
            : row.kind === 'action'
              ? 'action'
              : row.kind === 'tool' || row.invocation?.includes(':tool:')
                ? 'tool'
                : 'agent',
        ...(editorName ? { addedBy: editorName } : {}),
        ...(row.detail ? { note: row.detail } : {}),
        ...(row.question ? { asked: row.question } : {}),
        ...(call?.gather_limit ? { gatherLimit: call.gather_limit } : {}),
        attempts,
        ...(stepTurns ? { turns: stepTurns } : {}),
        ...(replacementId
          ? {
              muted: true,
              replacedBy: replacementId,
              replacedByLabel: displayLabels.get(replacementId) ?? replacementId,
            }
          : {}),
        ...(replaces
          ? {
              replacesOriginal: replaces.original,
              replacesOriginalLabel: displayLabels.get(replaces.original) ?? replaces.original,
            }
          : {}),
      };
    });
  }
  const view = run.view;
  if (!view) return [];
  const skipped = new Set(
    run.events.flatMap((event) =>
      event.event === 'step_skipped' && event.step ? [event.step] : [],
    ),
  );
  const addedBy = new Map(
    run.events.flatMap((event) =>
      event.event === 'step_added' && event.step
        ? [[event.step, typeof event.by === 'string' ? event.by : ''] as const]
        : [],
    ),
  );
  const steps = view.steps.map((step): FlowStep => {
    const call = resolveMatchingFlowCall(callsByInvocation, step.invocation, step.handle);
    const stall = replacements.failedStall.get(step.id);
    const replacementId = step.replaced_by || replacements.replacedBy.get(step.id);
    const replacesFromEvent = replacements.replaces.get(step.id);
    const replaces =
      replacesFromEvent ??
      (step.replaces
        ? { original: step.replaces, editor: step.added_by ?? '' }
        : undefined);
    const stepInput = firstExplicitPayload(step.input, call?.input);
    const stepOutput = firstExplicitPayload(step.output, step.answer, call?.output, call?.answer);
    const childSessionId = step.child_session_id ?? call?.child_session_id ?? undefined;
    const stepTurns = mergeFlowCallTurns(step.turns, call?.turns);
    const attempts = stepTurns && stepTurns.length > 1 ? 1 : stepAttempts(run, step);
    const rawAddedBy = step.added_by || addedBy.get(step.id) || '';
    const resolvedEditor =
      (step.added_by && step.added_by !== replaces?.original ? step.added_by : '') ||
      (replaces && replaces.editor && replaces.editor !== replaces.original
        ? replaces.editor
        : replaces
          ? singleEditor || editOrigin(rawAddedBy)
          : editOrigin(rawAddedBy));
    return {
      id: step.id,
      target: step.target,
      targetLabel: flowTargetLabel(step.target, agentRef),
      input: stepInput,
      ...(stepOutput !== undefined ? { output: stepOutput } : {}),
      after: step.after,
      status:
        step.status === 'pending' && run.status !== 'running'
          ? flowCallStatus('not_run')
          : workflowStepStatus(step, skipped.has(step.id), stall),
      ...(step.handle ? { handle: step.handle } : {}),
      ...(childSessionId ? { childSessionId } : {}),
      kind: view.editors.includes(step.target)
        ? 'editor'
        : call?.kind === 'flow' || step.invocation?.includes(':flow:')
          ? 'flow'
          : call?.kind === 'tool' || step.invocation?.includes(':tool:')
            ? 'tool'
            : 'agent',
      ...(addedBy.has(step.id) ? { addedBy: resolvedEditor || t`an editor` } : {}),
      ...(step.description ? { note: step.description } : {}),
      attempts,
      ...(stepTurns ? { turns: stepTurns } : {}),
      ...(replacementId
        ? {
            muted: true,
            replacedBy: replacementId,
          }
        : {}),
      ...(replaces
        ? {
            replacesOriginal: replaces.original,
          }
        : {}),
      ...forkFields(step as Record<string, unknown>),
    };
  });
  const known = withForks(steps, view, run, agentRef);
  for (const proposal of view.awaiting_approval) {
    if (known.has(proposal.id)) continue;
    steps.push({
      id: proposal.id,
      target: proposal.target,
      targetLabel: flowTargetLabel(proposal.target, agentRef),
      input: proposal.input,
      after: proposal.after,
      status: PROPOSED,
      kind: 'proposal',
      addedBy: proposal.by || 'an editor',
      ...(proposal.reason ? { note: proposal.reason } : {}),
      attempts: 0,
    });
  }
  return steps;
}

/** A fork row's own fields: the step it copies and the note it diverges on. */
function forkFields(step: Record<string, unknown>): Pick<FlowStep, 'forkOf' | 'note'> {
  const forkOf = typeof step['fork_of'] === 'string' ? step['fork_of'] : '';
  if (!forkOf) return {};
  const note = typeof step['note'] === 'string' ? step['note'] : '';
  return { forkOf, ...(note ? { note } : {}) };
}

/**
 * Add the run's forks beside their steps and make each step's dependents wait on
 * them too. A fork arrives as a step row right after its step (`fork_of` set) or
 * in the view's `forks` list once the step's wait reported it; the list adds only
 * forks the steps do not already carry. Returns the ids now present.
 */
function withForks(
  steps: FlowStep[],
  view: NonNullable<FlowRun['view']>,
  run: FlowRun,
  agentRef: string,
): Set<string> {
  const known = new Set(steps.map((step) => step.id));
  const listed = Array.isArray((view as Record<string, unknown>)['forks'])
    ? ((view as Record<string, unknown>)['forks'] as unknown[])
    : [];
  for (const raw of listed) {
    const row = asRecord(raw);
    const id = typeof row?.['id'] === 'string' ? row['id'] : '';
    const forkOf = typeof row?.['fork_of'] === 'string' ? row['fork_of'] : '';
    const original = steps.find((step) => step.id === forkOf);
    if (!row || !id || !original || known.has(id)) continue;
    const handle = typeof row['handle'] === 'string' ? row['handle'] : '';
    const note = typeof row['note'] === 'string' ? row['note'] : '';
    const status = typeof row['status'] === 'string' ? row['status'] : '';
    let at = steps.indexOf(original) + 1;
    while (steps[at]?.forkOf === forkOf) at += 1;
    steps.splice(at, 0, {
      id,
      target: original.target,
      targetLabel: flowTargetLabel(original.target, agentRef),
      input: original.input,
      after: [...original.after],
      status:
        !status && run.status === 'running'
          ? workflowStepStatus({ status: 'running' })
          : flowCallStatus(status),
      ...(handle ? { handle } : {}),
      kind: original.kind === 'editor' ? 'agent' : original.kind,
      forkOf,
      ...(note ? { note } : {}),
      attempts: 1,
    });
    known.add(id);
  }
  const forks = new Map<string, string[]>();
  for (const step of steps)
    if (step.forkOf) forks.set(step.forkOf, [...(forks.get(step.forkOf) ?? []), step.id]);
  if (!forks.size) return known;
  for (const step of steps) {
    if (step.forkOf) continue;
    const extra = step.after.flatMap((id) => forks.get(id) ?? []).filter((id) => id !== step.id);
    if (!extra.length) continue;
    step.after = [...new Set([...step.after, ...extra])];
    step.alsoWaitsOn = extra;
  }
  return known;
}

/** How many times a workflow step ran: the distinct calls and tasks recorded for it. */
function stepAttempts(run: FlowRun, step: WorkflowStep): number {
  const keyed = (invocation: string) =>
    invocation.includes(`=step:${step.id}:`) || invocation.includes(`:step:${step.id}:`);
  const invocations = new Set(
    run.calls.flatMap((call) => (keyed(call.invocation) ? [call.invocation] : [])),
  );
  if (step.invocation) invocations.add(step.invocation);
  const handles = new Set(
    run.events.flatMap((event) =>
      event.step === step.id && typeof event.handle === 'string' && event.handle
        ? [event.handle]
        : [],
    ),
  );
  return Math.max(invocations.size, handles.size);
}

/** One member of a flow without a workflow: a council member, an arena entry, or a call. */
export interface FlowMember {
  key: string;
  label: string;
  target: string;
  targetLabel: string;
  status: FlowState;
  handle?: string;
  childSessionId?: string;
  input?: unknown;
  output?: unknown;
  /** The label drawn on the track, e.g. "Usability review"; `label` when absent. */
  drawnLabel?: string;
  /** Short human title for the member from the backend source (`call.title` / args). */
  title?: string;
  /** Structured outcome reported by the backend (`done`, `blocked`, `partial`, `failed`). */
  outcome?: string;
  /** The arena judge picked this entry. */
  chosen: boolean;
  /** The perspective a council member was asked to answer from, when the agent named one. */
  perspective?: string;
  /** Shared by the calls the flow started together (one gather). */
  together?: string;
  /** How many of those calls the flow let run at once; absent when it set no bound. */
  atOnce?: number;
  /** Ordered follow-up turns sent to the same child conversation (`ctx.follow_up`). */
  turns?: FlowCallTurn[];
}

/** The judge's verdict or the synthesis a finished council or arena returned. */
export interface FlowVerdict {
  /** Arena: the 0-based entry the judge picked, as the judge numbered them. */
  winner?: number;
  rationale?: string;
  /** The flow's answer: a council's synthesis, an arena's winning entry with the verdict. */
  answer?: string;
  /** Short 1–2 plain-sentence verdict answering the question directly. */
  verdict?: string;
}

export function flowVerdict(run: FlowRun): FlowVerdict {
  const result = asRecord(run.result);
  const topVerdict =
    typeof run.verdict === 'string' && run.verdict.trim() ? run.verdict.trim() : undefined;
  if (!result) {
    return {
      ...(typeof run.result === 'string' ? { answer: run.result } : {}),
      ...(topVerdict ? { verdict: topVerdict } : {}),
    };
  }
  const resultVerdict =
    typeof result.verdict === 'string' && result.verdict.trim()
      ? result.verdict.trim()
      : undefined;
  const shortVerdict = topVerdict ?? resultVerdict;
  return {
    ...(typeof result.winner === 'number' ? { winner: result.winner } : {}),
    ...(typeof result.rationale === 'string' ? { rationale: result.rationale } : {}),
    ...(typeof result.answer === 'string' ? { answer: result.answer } : {}),
    ...(shortVerdict ? { verdict: shortVerdict } : {}),
  };
}

/**
 * A council's members or an arena's entries: the calls its result lists, or
 * while it runs, the calls gathered together with the first one. A synthesis
 * or judge run as a call of its own is the flow's closing step, not a member.
 */
function memberCalls(run: FlowRun, calls: FlowCall[]): FlowCall[] {
  if (run.flow !== 'council' && run.flow !== 'arena') return calls;
  const result = asRecord(run.result);
  const listed = result?.[run.flow === 'council' ? 'members' : 'entries'];
  if (Array.isArray(listed) && listed.length) {
    const handles = new Set(listed.filter((value): value is string => typeof value === 'string'));
    return calls.filter((call) => call.handle !== undefined && handles.has(call.handle));
  }
  const group = calls[0]?.together;
  return group ? calls.filter((call) => call.together === group) : calls;
}

/**
 * The tasks a flow started, labelled as that flow names them. Arena entries
 * use the judge's own numbering (from 1) so its rationale reads against them.
 */
export function flowMembers(
  run: FlowRun,
  agentRef: string,
  args?: Record<string, unknown>,
): FlowMember[] {
  const options = asRecord(args?.options);
  const inputRecord = asRecord(args?.input);
  const rawPerspectives = Array.isArray(options?.perspectives)
    ? options.perspectives
    : Array.isArray(inputRecord?.perspectives)
      ? inputRecord.perspectives
      : Array.isArray(args?.perspectives)
        ? args.perspectives
        : [];
  const perspectiveEntries = rawPerspectives
    .map((value): { title?: string; perspective?: string } | undefined => {
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed ? { perspective: trimmed } : undefined;
      }
      const rec = asRecord(value);
      if (!rec) return undefined;
      const entryTitle = typeof rec.title === 'string' ? rec.title.trim() || undefined : undefined;
      const entryPerspective =
        typeof rec.perspective === 'string' ? rec.perspective.trim() || undefined : undefined;
      return entryTitle || entryPerspective
        ? { ...(entryTitle ? { title: entryTitle } : {}), ...(entryPerspective ? { perspective: entryPerspective } : {}) }
        : undefined;
    })
    .filter((entry): entry is { title?: string; perspective?: string } => entry !== undefined);
  const rawTitles = Array.isArray(options?.titles)
    ? options.titles
    : Array.isArray(inputRecord?.titles)
      ? inputRecord.titles
      : Array.isArray(args?.titles)
        ? args.titles
        : [];
  const titles = rawTitles.filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  const verdict = flowVerdict(run);
  const calls = memberCalls(
    run,
    run.calls.filter((call) => call.kind !== 'ask'),
  );
  // Any other flow names a call by the agent it ran, numbered among that agent's calls.
  const named = (call: FlowCall) =>
    call.target !== '' && call.target !== 'self' && call.target !== agentRef;
  const perTarget = new Map<string, number>();
  for (const call of calls) perTarget.set(call.target, (perTarget.get(call.target) ?? 0) + 1);
  const seen = new Map<string, number>();
  return calls.map((call, index): FlowMember => {
    const nth = (seen.get(call.target) ?? 0) + 1;
    seen.set(call.target, nth);
    const number = index + 1;
    const label =
      run.flow === 'council'
        ? t`Member ${number}`
        : run.flow === 'arena'
          ? t`Entry ${number}`
          : named(call)
            ? (perTarget.get(call.target) ?? 0) > 1
              ? `${call.target} ${nth}`
              : call.target
            : t`Call ${number}`;
    const entry =
      run.flow === 'council' && perspectiveEntries.length
        ? perspectiveEntries[index % perspectiveEntries.length]
        : undefined;
    const perspective = entry?.perspective;
    const explicitTitle =
      call.title?.trim() ||
      entry?.title ||
      (run.flow === 'council' && titles.length ? titles[index % titles.length] : undefined) ||
      undefined;
    const explicitOutcome = call.outcome?.trim() || undefined;
    const drawnLabel = explicitTitle || label;
    const memberInput = firstExplicitPayload(call.input);
    const memberOutput = firstExplicitPayload(call.output, call.answer);
    return {
      key: call.invocation || `${index}`,
      label,
      ...(explicitTitle ? { title: explicitTitle } : {}),
      ...(explicitOutcome ? { outcome: explicitOutcome } : {}),
      drawnLabel,
      target: call.target,
      targetLabel: flowTargetLabel(call.target, agentRef),
      status: flowCallStatus(call.status, explicitOutcome),
      ...(call.handle ? { handle: call.handle } : {}),
      ...(call.child_session_id ? { childSessionId: call.child_session_id } : {}),
      ...(memberInput !== undefined ? { input: memberInput } : {}),
      ...(memberOutput !== undefined ? { output: memberOutput } : {}),
      ...(call.turns?.length ? { turns: call.turns } : {}),
      ...(call.together ? { together: call.together } : {}),
      ...(atOnce(run.max_concurrency, call.gather_limit)
        ? { atOnce: atOnce(run.max_concurrency, call.gather_limit) }
        : {}),
      chosen: run.flow === 'arena' && verdict.winner === index + 1,
      ...(perspective ? { perspective } : {}),
    };
  });
}

/**
 * How many calls may run at once under the bounds given (the flow's
 * `max_concurrency`, a gather's limit): the tightest one set, or 0 when none is.
 */
export function atOnce(...bounds: (number | undefined)[]): number {
  const set = bounds.filter((bound): bound is number => Boolean(bound && bound > 0));
  return set.length ? Math.min(...set) : 0;
}

/** How many rows a flow run has, named as the flow names them: "3 steps", "1 entry". */
export function flowRowCount(count: number, stepwise: boolean, flow: string | undefined): string {
  if (stepwise) return plural(count, { one: '# step', other: '# steps' });
  if (flow === 'arena') return plural(count, { one: '# entry', other: '# entries' });
  if (flow === 'council') return plural(count, { one: '# member', other: '# members' });
  return plural(count, { one: '# task', other: '# tasks' });
}

const TALLY_ORDER: Record<FlowTone, number> = {
  done: 0,
  running: 1,
  waiting: 2,
  proposed: 3,
  partial: 4,
  blocked: 5,
  failed: 6,
  cancelled: 7,
  unknown: 8,
};

/** Counts of steps by state, in words: "1 done, 1 failed, 3 skipped". */
export function stepTally(states: readonly FlowState[]): string {
  const counts = new Map<string, { state: FlowState; count: number }>();
  for (const state of states) {
    const existing = counts.get(state.word);
    if (existing) existing.count += 1;
    else counts.set(state.word, { state, count: 1 });
  }
  return [...counts.values()]
    .sort((a, b) => TALLY_ORDER[a.state.tone] - TALLY_ORDER[b.state.tone])
    .map(({ state, count }) => {
      if (state.tone === 'done') {
        return plural(count, { one: '# done', other: '# done' });
      }
      if (state.tone === 'partial') {
        return plural(count, { one: '# partial', other: '# partial' });
      }
      if (state.tone === 'blocked') {
        return plural(count, { one: '# blocked', other: '# blocked' });
      }
      if (state.tone === 'running') {
        return plural(count, { one: '# running', other: '# running' });
      }
      if (state.tone === 'waiting') {
        return plural(count, { one: '# waiting', other: '# waiting' });
      }
      if (state.tone === 'failed') {
        return plural(count, { one: '# failed', other: '# failed' });
      }
      return t({
        message: `${count} ${state.word}`,
        comment: 'A count of steps and their state, e.g. "3 skipped"',
      });
    })
    .join(', ');
}

/**
 * The script the agent wrote, as JSON a person can copy: the workflow's steps
 * (live, including steps editors added) with its task and editing bounds, or a
 * flow's input and options.
 */
export function flowScriptJson(run: FlowRun, args?: Record<string, unknown>): string {
  const view = run.view;
  if (view) {
    return JSON.stringify(
      {
        ...(typeof args?.task === 'string' && args.task ? { task: args.task } : {}),
        workflow: {
          steps: view.steps.map((step) => ({
            id: step.id,
            target: step.target,
            after: step.after,
            ...(step.input !== undefined && step.input !== null ? { input: step.input } : {}),
            ...(step.description ? { description: step.description } : {}),
          })),
        },
        editors: view.editors,
        max_added_steps: view.max_added_steps ?? null,
        max_edit_rounds: view.max_edit_rounds ?? null,
        approve_edits: view.approve_edits,
      },
      null,
      2,
    );
  }
  return JSON.stringify(
    {
      flow: run.flow,
      input: args?.input ?? null,
      options: args?.options ?? null,
    },
    null,
    2,
  );
}

/** A step's instructions as readable text: strings as written, objects as JSON. */
export function inputText(input: unknown): string {
  if (input === undefined || input === null || input === '') return '';
  return typeof input === 'string' ? input : JSON.stringify(input, null, 2);
}

/** Primary input that started the flow: prefers `run.input`, falls back to tool call args. */
export function flowRunInput(run: FlowRun, args?: Record<string, unknown>): unknown {
  if (run.input !== undefined && run.input !== null && run.input !== '') return run.input;
  if (args?.input !== undefined && args.input !== null && args.input !== '') return args.input;
  if (typeof args?.task === 'string' && args.task.trim()) return args.task;
  if (args && Object.keys(args).length > 0) return args;
  return undefined;
}

export interface FlowProducedArtifact {
  kind: 'file' | 'collection' | 'state' | 'artifact' | 'metric' | 'item';
  label: string;
  role?: string;
  path?: string;
  key?: string;
  count?: number;
  value?: string;
}

/** A workflow_state key that a later step replaced under later-wins fold semantics. */
export interface FlowReplacedStateValue {
  key: string;
  earlierHandle?: string;
  laterHandle?: string;
  earlierStep?: string;
  laterStep?: string;
  earlierValue?: unknown;
  laterValue?: unknown;
  index?: number;
}

export interface FlowNormalizedResult {
  answer?: string;
  verdict?: string;
  raw: unknown;
  alsoProduced: FlowProducedArtifact[];
  replacedState: FlowReplacedStateValue[];
}

const READABLE_TEXT_KEYS = [
  'answer',
  'synthesis',
  'rationale',
  'question',
  'prompt',
  'task',
  'goal',
  'query',
  'instructions',
  'instruction',
  'summary',
  'report',
  'message',
  'content',
  'text',
  'output',
  'description',
  'brief',
  'hypothesis',
  'verdict',
] as const;

const FILE_PATH_KEYS = [
  'report_path',
  'report_file',
  'votes_path',
  'votes_file',
  'output_path',
  'file_path',
  'artifact_path',
  'markdown_path',
  'path',
] as const;

const GENERIC_PAYLOAD_SKIP_KEYS = new Set([
  'also_produced',
  'conflicts',
  'members',
  'entries',
  'steps',
  'calls',
  'events',
  'messages',
  'options',
  'handles',
  'files',
  'artifacts',
  'perspectives',
  'titles',
]);

function humanizeKey(key: string): string {
  const spaced = key.replaceAll(/[_-]+/gu, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

function summarizeRecordAsProse(record: Record<string, unknown>): string {
  // First look for a primary prose field.
  const primaryParts: string[] = [];
  const used = new Set<string>();
  for (const key of READABLE_TEXT_KEYS) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      primaryParts.push(val.trim());
      used.add(key);
      // One clear primary prose body is enough unless there is a companion rationale/summary.
      if (key !== 'verdict') break;
    }
  }
  if (primaryParts.length > 0) {
    // Include compact secondary context fields if the primary text is short and helpful metadata exists
    // (e.g. scope, constraints, focus, audience, criteria) without dumping raw JSON noise.
    const extras: string[] = [];
    for (const [k, v] of Object.entries(record)) {
      if (used.has(k) || v === undefined || v === null || v === '') continue;
      if (
        k === 'also_produced' ||
        k === 'members' ||
        k === 'entries' ||
        k === 'handles' ||
        k === 'options' ||
        k === 'raw'
      ) {
        continue;
      }
      if (typeof v === 'string' && v.trim() && v.length <= 280) {
        extras.push(`${humanizeKey(k)}: ${v.trim()}`);
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        extras.push(`${humanizeKey(k)}: ${String(v)}`);
      } else if (
        Array.isArray(v) &&
        v.length > 0 &&
        v.length <= 6 &&
        v.every((item) => typeof item === 'string' && item.trim().length <= 120)
      ) {
        extras.push(`${humanizeKey(k)}: ${(v as string[]).map((s) => s.trim()).join(', ')}`);
      }
      if (extras.length >= 4) break;
    }
    return extras.length > 0 ? `${primaryParts.join('\n\n')}\n\n${extras.join('\n')}` : primaryParts.join('\n\n');
  }

  // Otherwise format simple key-value entries cleanly as readable lines.
  const lines: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string') {
      lines.push(`${humanizeKey(key)}: ${value.trim()}`);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`${humanizeKey(key)}: ${String(value)}`);
    } else if (Array.isArray(value)) {
      if (value.every((item) => typeof item === 'string')) {
        lines.push(`${humanizeKey(key)}: ${(value as string[]).join(', ')}`);
      } else {
        lines.push(`${humanizeKey(key)}: ${plural(value.length, { one: '# item', other: '# items' })}`);
      }
    }
  }
  if (lines.length > 0) return lines.join('\n');
  try {
    return JSON.stringify(record, null, 2);
  } catch {
    return String(record);
  }
}

/**
 * Turn any flow/step input or output into both clean readable text and exact
 * formatted JSON so `<FlowPayloadSection>` can switch between them seamlessly.
 */
export function extractReadablePayload(value: unknown): {
  text: string;
  rawJson: string;
  isStructured: boolean;
} {
  if (value === undefined || value === null) {
    return { text: '', rawJson: '', isStructured: false };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { text: '', rawJson: '', isStructured: false };
    // Try parsing JSON strings (e.g. a delegated JSON payload serialized as text).
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        const rec = asRecord(parsed);
        if (rec) {
          return {
            text: summarizeRecordAsProse(rec),
            rawJson: JSON.stringify(parsed, null, 2),
            isStructured: true,
          };
        }
        return {
          text: JSON.stringify(parsed, null, 2),
          rawJson: JSON.stringify(parsed, null, 2),
          isStructured: true,
        };
      } catch {
        // Plain text that happens to start/end with braces.
      }
    }
    return { text: trimmed, rawJson: JSON.stringify(trimmed, null, 2), isStructured: false };
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    const text = String(value);
    return { text, rawJson: JSON.stringify(value, null, 2), isStructured: false };
  }
  const record = asRecord(value);
  let rawJson = '';
  try {
    rawJson = JSON.stringify(value, null, 2);
  } catch {
    rawJson = String(value);
  }
  if (record) {
    return { text: summarizeRecordAsProse(record), rawJson, isStructured: true };
  }
  if (Array.isArray(value)) {
    const allStrings = value.every((item) => typeof item === 'string');
    const text = allStrings ? (value as string[]).map((line) => `- ${line}`).join('\n') : rawJson;
    return { text, rawJson, isStructured: true };
  }
  return { text: rawJson, rawJson, isStructured: true };
}

/**
 * Normalize `run.result` into the unified Flow result contract (`answer`,
 * `alsoProduced`, `raw`) while gracefully supporting both the upcoming
 * `clio-agent` normalized shape and legacy flow result objects.
 */
export function flowNormalizedResult(run: FlowRun): FlowNormalizedResult {
  const verdict = flowVerdict(run);
  const record = asRecord(run.result);
  const alsoProduced: FlowProducedArtifact[] = [];
  const seenPaths = new Set<string>();
  const addFile = (path: string, label?: string, role?: string) => {
    const trimmed = path.trim();
    if (!trimmed || seenPaths.has(trimmed)) return;
    seenPaths.add(trimmed);
    const shortName = trimmed.split(/[\\/]/u).at(-1) || trimmed;
    alsoProduced.push({
      kind: 'file',
      label: label || shortName,
      path: trimmed,
      ...(role ? { role } : {}),
    });
  };

  const hasNormalizedShape = Boolean(
    record &&
      typeof record.answer === 'string' &&
      ('payload' in record || Array.isArray(record.also_produced)),
  );

  if (record) {
    // 1. Settled WP2 `also_produced`: Array<{ kind: "file"|"collection"|"state"|"artifact", label, role?, path?, key?, count? }>.
    if (Array.isArray(record.also_produced)) {
      for (const item of record.also_produced) {
        if (typeof item === 'string' && item.trim()) {
          const isPath = /[\\/]/u.test(item) || /\.[a-z0-9]{1,6}$/iu.test(item.trim());
          if (isPath) addFile(item);
          else alsoProduced.push({ kind: 'item', label: item.trim() });
          continue;
        }
        const entry = asRecord(item);
        if (!entry) continue;
        const path = typeof entry.path === 'string' ? entry.path.trim() : '';
        const label = typeof entry.label === 'string' ? entry.label.trim() : '';
        const role = typeof entry.role === 'string' ? entry.role.trim() : '';
        const key = typeof entry.key === 'string' ? entry.key.trim() : '';
        const count = typeof entry.count === 'number' ? entry.count : undefined;
        const rawKind = typeof entry.kind === 'string' ? entry.kind.trim() : '';
        const kind: FlowProducedArtifact['kind'] =
          rawKind === 'file' ||
          rawKind === 'collection' ||
          rawKind === 'state' ||
          rawKind === 'artifact'
            ? rawKind
            : path
              ? 'file'
              : count !== undefined
                ? 'collection'
                : 'item';
        const val =
          typeof entry.value === 'string' || typeof entry.value === 'number'
            ? String(entry.value)
            : count !== undefined
              ? String(count)
              : undefined;
        if (path) {
          addFile(path, label || undefined, role || undefined);
        } else if (label) {
          alsoProduced.push({
            kind,
            label:
              count !== undefined && !label.includes(String(count))
                ? `${count} ${label}`
                : val && !label.includes(val)
                  ? `${label}: ${val}`
                  : label,
            ...(role ? { role } : {}),
            ...(key ? { key } : {}),
            ...(count !== undefined ? { count } : {}),
            ...(val ? { value: val } : {}),
          });
        }
      }
    }

    // 2. Fallback file extraction from legacy result objects when `also_produced` is absent.
    if (!hasNormalizedShape && alsoProduced.length === 0) {
      for (const key of FILE_PATH_KEYS) {
        const val = record[key];
        if (typeof val === 'string' && val.trim()) {
          addFile(val, key.endsWith('_path') || key.endsWith('_file') ? undefined : humanizeKey(key));
        }
      }
      if (Array.isArray(record.files)) {
        for (const item of record.files) {
          if (typeof item === 'string' && item.trim()) addFile(item);
        }
      }
      if (Array.isArray(record.artifacts)) {
        for (const item of record.artifacts) {
          if (typeof item === 'string' && item.trim()) addFile(item);
          else {
            const art = asRecord(item);
            if (typeof art?.path === 'string') {
              addFile(art.path, typeof art.label === 'string' ? art.label : undefined);
            }
          }
        }
      }
    }

    // 3. Generically derive labelled collection summaries from top-level payload arrays
    //    (e.g. `verified`, `sources`, `rejected`, `gaps_unresolved`) without hardcoding flow-specific labels.
    const payloadRecord = hasNormalizedShape ? asRecord(record.payload) : record;
    if (payloadRecord) {
      const existingKeys = new Set(
        alsoProduced.flatMap((entry) =>
          [entry.key?.toLowerCase(), entry.label.toLowerCase()].filter(Boolean) as string[],
        ),
      );
      let derivedCount = 0;
      for (const [key, value] of Object.entries(payloadRecord)) {
        if (derivedCount >= 6) break;
        if (GENERIC_PAYLOAD_SKIP_KEYS.has(key) || existingKeys.has(key.toLowerCase())) continue;
        if (!Array.isArray(value) || value.length === 0) continue;
        const structured = value.every(
          (item) =>
            typeof item === 'string' ||
            (item !== null && typeof item === 'object' && !Array.isArray(item)),
        );
        if (!structured) continue;
        const label = `${humanizeKey(key)}: ${value.length}`;
        if (existingKeys.has(label.toLowerCase())) continue;
        alsoProduced.push({
          kind: 'collection',
          key,
          count: value.length,
          label,
        });
        existingKeys.add(key.toLowerCase());
        derivedCount += 1;
      }
    }
  }

  const payloadRecord = record
    ? hasNormalizedShape
      ? asRecord(record.payload)
      : record
    : undefined;
  const replacedState = extractReplacedState(run, payloadRecord);

  let answer: string | undefined;
  if (typeof run.result === 'string' && run.result.trim()) {
    answer = run.result.trim();
  } else if (verdict.answer?.trim()) {
    answer = verdict.answer.trim();
  } else if (verdict.rationale?.trim()) {
    answer = verdict.rationale.trim();
  } else if (record) {
    const extracted = extractReadablePayload(record).text;
    if (extracted) answer = extracted;
  } else if (verdict.verdict?.trim()) {
    answer = verdict.verdict.trim();
  }

  const raw =
    hasNormalizedShape && record && record.payload !== undefined && record.payload !== null
      ? record.payload
      : (run.result ?? (verdict.verdict ? { verdict: verdict.verdict } : undefined));

  return {
    ...(answer ? { answer } : {}),
    ...(verdict.verdict ? { verdict: verdict.verdict } : {}),
    raw,
    alsoProduced,
    replacedState,
  };
}

function handleToStepLabelMap(run: FlowRun): Map<string, string> {
  const labels = new Map<string, string>();
  if (run.view?.steps) {
    for (const step of run.view.steps) {
      const handle = typeof step.handle === 'string' ? step.handle.trim() : '';
      if (!handle) continue;
      const stepLabel =
        (typeof step.label === 'string' && step.label.trim()) ||
        (typeof step.id === 'string' && step.id.trim()) ||
        (typeof step.target === 'string' && step.target.trim()) ||
        '';
      if (stepLabel) labels.set(handle, stepLabel);
    }
  }
  for (const call of run.calls) {
    const handle = call.handle.trim();
    if (!handle || labels.has(handle)) continue;
    const callLabel = call.label?.trim() || call.title?.trim() || call.target.trim();
    if (callLabel) labels.set(handle, callLabel);
  }
  return labels;
}

function extractReplacedState(
  run: FlowRun,
  payloadRecord: Record<string, unknown> | undefined,
): FlowReplacedStateValue[] {
  const rawRows: unknown[] = Array.isArray(payloadRecord?.conflicts)
    ? payloadRecord.conflicts
    : run.events.filter((event) => event.event === 'workflow_state_conflict');
  if (rawRows.length === 0) return [];
  const stepLabels = handleToStepLabelMap(run);
  const finalState = asRecord(payloadRecord?.workflow_state);
  const items: FlowReplacedStateValue[] = [];
  for (const raw of rawRows) {
    const row = asRecord(raw);
    if (!row) continue;
    const key = typeof row.key === 'string' ? row.key.trim() : '';
    if (!key) continue;
    const earlierHandle =
      typeof row.earlier === 'string' && row.earlier.trim() ? row.earlier.trim() : undefined;
    const laterHandle =
      typeof row.later === 'string' && row.later.trim() ? row.later.trim() : undefined;
    const earlierStep =
      (typeof row.earlier_step === 'string' && row.earlier_step.trim()) ||
      (earlierHandle ? stepLabels.get(earlierHandle) : undefined);
    const laterStep =
      (typeof row.later_step === 'string' && row.later_step.trim()) ||
      (laterHandle ? stepLabels.get(laterHandle) : undefined);
    const hasEarlierValue = Object.prototype.hasOwnProperty.call(row, 'earlier_value');
    const hasLaterValue = Object.prototype.hasOwnProperty.call(row, 'later_value');
    const laterValue = hasLaterValue
      ? row.later_value
      : finalState && Object.prototype.hasOwnProperty.call(finalState, key)
        ? finalState[key]
        : undefined;
    items.push({
      key,
      ...(earlierHandle ? { earlierHandle } : {}),
      ...(laterHandle ? { laterHandle } : {}),
      ...(earlierStep ? { earlierStep } : {}),
      ...(laterStep ? { laterStep } : {}),
      ...(hasEarlierValue ? { earlierValue: row.earlier_value } : {}),
      ...(laterValue !== undefined ? { laterValue } : {}),
      ...(typeof row.index === 'number' ? { index: row.index } : {}),
    });
  }
  return items;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Parse a delegated task/subagent prompt according to the settled WP2 contract:
 * 1. Strip any `[CLIO; delegation; ...]` / `[Agent session ...; delegation; ...]`
 *    header and unwrap an outer JSON envelope (`assignment` / `question` field), then trim.
 * 2. Match ``Input:\n```json\n...\n``` `` and JSON.parse the captured block.
 * 3. Else JSON.parse when the trimmed text starts with `{` or `[`.
 * 4. Otherwise keep it as plain Markdown prose.
 */
export function parseDelegatedInput(rawText: string): { text: string; raw: unknown } {
  let body = rawText.trim();
  if (!body) return { text: '', raw: undefined };

  body = body
    .replace(/^\[(?:CLIO|Agent session[^\]]*);\s*delegation[^\]]*\]\r?\n?/iu, '')
    .trim();

  if (body.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(body);
      const record = asRecord(parsed);
      if (record) {
        const inner =
          typeof record.assignment === 'string'
            ? record.assignment
            : typeof record.question === 'string'
              ? record.question
              : undefined;
        if (inner !== undefined) {
          body = inner.trim();
        }
      }
    } catch {
      // Not valid JSON; continue with trimmed body.
    }
  }

  const fencedStart = /^Input:\r?\n```json\r?\n/u.exec(body);
  if (fencedStart) {
    const start = fencedStart[0].length;
    const fenceRe = /\r?\n```(?=\r?\n|$)/gu;
    fenceRe.lastIndex = start;
    const candidates: number[] = [];
    let match = fenceRe.exec(body);
    while (match !== null) {
      candidates.push(match.index);
      match = fenceRe.exec(body);
    }
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      try {
        const parsed: unknown = JSON.parse(body.slice(start, candidates[i]));
        const readable = extractReadablePayload(parsed);
        return { text: readable.text, raw: parsed };
      } catch {
        // Try an earlier closing fence if trailing evidence also contains fences.
      }
    }
  }

  if (body.startsWith('{') || body.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(body);
      const readable = extractReadablePayload(parsed);
      return { text: readable.text, raw: parsed };
    } catch {
      // Fall through to plain prose.
    }
  }

  return { text: body, raw: body };
}
