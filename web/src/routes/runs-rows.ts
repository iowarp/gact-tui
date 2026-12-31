/** Run rows for the Runs page: tasks and flow runs, built from snapshots (pure). */
import type {
  ClioRepository,
  RunState,
  Session,
  TaskPage,
  TaskSnapshot,
  TranscriptSnapshot,
  Workspace,
} from '@clio/core/v3';
import { TransportError, operationalRunStateSchema } from '@clio/core/v3';
import type { ComputeEndpoint } from '@/components/clio/machines/machine-compute-surface';
import { flowToolDescriptor } from '@/components/clio/flow-tool-presentation';
import { TOOL_OPERATIONS } from '@/components/clio/tool-operation-contract';
import { capitalize, vocab } from '@/lib/brand-vocabulary';
import { stripInlineMarkdown, truncate } from '@clio/view-kit/react/format';
import { jobFromTask } from '@/lib/job-snapshot';
import { formatClockTime } from '@clio/view-kit/react/locale-format';
import { RUN_REASON_TRUNCATE_CHARS } from '@/lib/runtime-limits';
import {
  workspaceLabels,
  workspaceLabelText,
  type WorkspaceDisplayLabel,
} from '@/lib/workspace-labels';
import { t, ph } from '@lingui/core/macro';

export type RunSource = 'agent_task' | 'mcp_task' | 'unknown' | 'flow';

export interface RunRow {
  progress?: Record<string, unknown>;
  taskKind?: string;
  assignment?: string;
  ownerSessionId?: string;
  cancelRequested?: boolean;
  cancellable?: boolean;
  handleId: string;
  taskId: string;
  label: string;
  state: RunState;
  reportedStatus: string;
  statusReason?: string;
  statusDetail?: string;
  source: RunSource;
  host: string;
  placement: string;
  workspaceLabel: string;
  workspaceLabelFields: WorkspaceDisplayLabel;
  workspaceId?: string;
  targetSessionId?: string;
  updatedAt: string;
  /** When the run was created and when it reached a final state, for "running 4m" and "done in 6m". */
  createdAt?: string;
  terminalAt?: string;
  /** How long a child agent ran, for rows without a timestamp (a conversation's rail). */
  elapsedMs?: number;
  /** The task handle of a flow run, opened in its conversation with `?flow=`. */
  flowHandle?: string;
  /** Compute site ID when this row represents a site needing sign-in. */
  computeSignInSiteId?: string;
  /** Parent task handle when this row is nested under an owning operation. */
  parentHandle?: string;
  /** True when this row is a per-job child projected from a relay operation. */
  isRelayJobChild?: boolean;
  /** Structured relay job outcome (e.g. `succeeded`, `needs_decision`, `failed`, `cancelled`). */
  jobOutcome?: string;
  /** Scheduler job ID (e.g. Slurm job number) when the row is a relay job. */
  jobId?: string;
  /** Chronological index of this job within its parent operation. */
  jobIndex?: number;
  /** Run duration in milliseconds reported by the job snapshot. */
  jobDurationMs?: number;
  /** Positive integer turn counter emitted by the server for same-handle follow-ups. */
  turn?: number;
  /** The task snapshot the row was built from, for its job, backend and call facts. */
  task?: TaskSnapshot;
}

export const NON_CANCELLABLE_TURN_STATES = new Set<RunRow['state']>([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'stopped',
  'yielded',
  'stopping',
  'cancellation_requested',
]);

export function positiveTaskTurn(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

export function expectedTurnsForHandle(
  handle: string,
  turn: number | null | undefined,
): Record<string, number> | undefined {
  if (!handle || turn === undefined || turn === null) return undefined;
  const actual = positiveTaskTurn(turn);
  if (actual === undefined) {
    throw new RangeError(`Expected turn for ${handle} must be a positive integer`);
  }
  return { [handle]: actual };
}

export interface RunTurnIdentity {
  key: string;
  /** True when derived from an authoritative server-emitted positive integer `turn`. */
  authoritative: boolean;
  turn?: number;
}

export function runTurnIdentity(row: RunRow): RunTurnIdentity {
  const turn = positiveTaskTurn(row.turn ?? row.task?.turn);
  if (turn !== undefined) {
    return { key: `turn:${turn}`, authoritative: true, turn };
  }
  return {
    key: `meta:${JSON.stringify([
      row.ownerSessionId ?? '',
      row.task?.owner.assignment_id ?? '',
      row.task?.invocation_id ?? '',
      row.createdAt ?? '',
      row.task?.backend?.execution_key ?? '',
      row.task?.backend?.task_id ?? '',
      row.task?.wake_trigger ?? '',
      row.task?.description ?? '',
    ])}`,
    authoritative: false,
  };
}

export function runTurnKey(row: RunRow): string {
  return runTurnIdentity(row).key;
}

export function scopedRunTurnKey(scope: string, handleId: string, turnKey: string): string {
  return JSON.stringify([scope, handleId, turnKey]);
}

export function isRunTurnActiveForCancel(row: RunRow): boolean {
  return (
    !row.cancelRequested &&
    !row.terminalAt &&
    !NON_CANCELLABLE_TURN_STATES.has(row.state)
  );
}

export function isActiveCancellableTurn(row: RunRow): boolean {
  return Boolean(row.cancellable) && isRunTurnActiveForCancel(row);
}

/** Build Needs-you rows for Compute sites that currently require the person's sign-in. */
export function buildSiteSignInRows(endpoints: readonly ComputeEndpoint[]): RunRow[] {
  const computeLabel = t`Compute`;
  return endpoints.map((endpoint) => ({
    handleId: `compute-sign-in:${endpoint.id}`,
    taskId: endpoint.id,
    taskKind: 'ComputeSignIn',
    label: t`Sign in to ${ph({ site: endpoint.title })}`,
    state: 'waiting_user',
    reportedStatus: 'needs_sign_in',
    statusReason: endpoint.caption || t`Sign-in needed to use this compute site`,
    source: 'mcp_task',
    host: endpoint.title,
    placement: 'remote',
    workspaceLabel: computeLabel,
    workspaceLabelFields: { name: computeLabel, qualifiers: [] },
    createdAt: endpoint.statusChangedAt,
    updatedAt: endpoint.statusChangedAt ?? '',
    cancellable: false,
    computeSignInSiteId: endpoint.id,
  }));
}

export function runSourceLabel(source: RunSource): string {
  switch (source) {
    case 'agent_task':
      return t`Agent`;
    case 'mcp_task':
      return t`Tool`;
    case 'flow':
      return t`Flow`;
    case 'unknown':
      return t`Unknown source`;
  }
}

const JSON_STRING_BODY = '[^"\\\\]*(?:\\\\.[^"\\\\]*)*';
const TRUNCATED_JSON_OBJECT_RE = new RegExp(
  `^\\{\\s*(?:"${JSON_STRING_BODY}"\\s*:|"${JSON_STRING_BODY}$)`,
  'u',
);
const TRUNCATED_JSON_ARRAY_RE = new RegExp(
  `^\\[(?:\\s*\\[)*\\s*(?:\\{\\s*(?:"${JSON_STRING_BODY}"\\s*:|"${JSON_STRING_BODY}$|\\})|"${JSON_STRING_BODY}"\\s*(?:,|$)|"${JSON_STRING_BODY}$|(?:true|false|null|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\s*,)`,
  'u',
);

function looksLikeTruncatedJson(trimmed: string): boolean {
  if (trimmed.startsWith('{')) return TRUNCATED_JSON_OBJECT_RE.test(trimmed);
  if (trimmed.startsWith('[')) return TRUNCATED_JSON_ARRAY_RE.test(trimmed);
  return false;
}

function embeddedFailureMessage(raw: string): string | undefined {
  const embeddedReason = raw.match(
    /"(?:last_error|protocol_error|message|error)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/,
  );
  if (!embeddedReason?.[1]) return undefined;
  try {
    const decoded = (JSON.parse(`"${embeddedReason[1]}"`) as string).trim();
    return decoded || undefined;
  } catch {
    const fallback = embeddedReason[1].trim();
    return fallback || undefined;
  }
}

/** Human-readable text from a server-authored failure or uncertain reason (JSON or plain text). */
export function readableFailureReason(reason: string | undefined): string | undefined {
  const trimmed = reason?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      if (!Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const result = record.mcp_result;
        const nestedProtocolError =
          result && typeof result === 'object'
            ? (result as Record<string, unknown>).protocol_error
            : undefined;
        const nestedErrorMessage =
          record.error && typeof record.error === 'object'
            ? (record.error as Record<string, unknown>).message
            : undefined;
        for (const candidate of [
          record.last_error,
          nestedProtocolError,
          record.protocol_error,
          record.message,
          record.error,
          nestedErrorMessage,
        ]) {
          if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
        }
      }
      return (
        embeddedFailureMessage(trimmed) ??
        t`The server reported structured failure details for this run.`
      );
    }
  } catch {
    // Plain or truncated server-authored reasons fall through below.
  }
  const embedded = embeddedFailureMessage(trimmed);
  if (embedded) return embedded;
  if (looksLikeTruncatedJson(trimmed))
    return t`The server reported structured failure details for this run.`;
  return trimmed;
}

/** One readable line from a server-authored failure reason (JSON or text). */
export function conciseReason(reason: string | undefined): string | undefined {
  const readable = readableFailureReason(reason);
  if (!readable) return undefined;
  return truncate(readable, RUN_REASON_TRUNCATE_CHARS);
}

/** Shared human-readable failure reason for a run row (never raw structured JSON). */
export function runFailureReason(
  row: Pick<RunRow, 'statusReason' | 'statusDetail'>,
): string | undefined {
  return readableFailureReason(row.statusDetail) ?? (row.statusReason?.trim() || undefined);
}

/** Raw server status payload when it carries structured/extra content beyond the readable reason. */
export function rawFailurePayload(
  row: Pick<RunRow, 'statusReason' | 'statusDetail'>,
): string | undefined {
  const raw = row.statusDetail?.trim();
  if (!raw) return undefined;
  const readable = runFailureReason(row);
  return readable && raw === readable ? undefined : raw;
}

function normalizeFailureReason(text: string): string {
  return text
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/[.!?:;…。\s]+$/gu, '')
    .toLowerCase();
}

/** True when two failure reasons convey the same cause aside from whitespace, case, or trailing punctuation. */
export function sameFailureReason(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const left = normalizeFailureReason(a);
  const right = normalizeFailureReason(b);
  return Boolean(left) && left === right;
}

function isRemoteOrRelayJob(run: TaskSnapshot): boolean {
  if (run.kind !== 'MCP') return false;
  if (run.backend?.placement === 'remote') return true;
  if (run.backend?.server === 'relay') return true;
  if (run.tool === 'relay_run' || run.tool?.startsWith('relay_')) return true;
  return Boolean(
    run.metadata &&
      typeof run.metadata === 'object' &&
      ('job' in run.metadata || 'io.iowarp.clio-relay/job' in run.metadata),
  );
}

const TASK_RAW_PAGE_LIMIT = 200;
/** Minimum visible top-level runs to accumulate per page before stopping. */
const TARGET_VISIBLE_RUNS = 50;
/** Safety cap on raw backend pages scanned per step so a huge history stays bounded. */
const MAX_RAW_PAGES_PER_STEP = 10;
/** Safety cap on active-task pages followed by Activity so waiting work stays bounded. */
export const MAX_ACTIVE_TASK_PAGES = 25;

export interface FetchActiveTasksOptions {
  cursor?: string;
  maxPages?: number;
}

/**
 * Walk a bounded batch of `active_only=true` task pages so older waiting work
 * (such as a Subagent waiting for input behind >200 newer active tasks) still
 * surfaces. When active tasks fit in a single page (<=200), this performs one
 * request. If more pages remain after the page cap, `cursor` is returned so the
 * caller can show an explicit incomplete state and continue on demand.
 */
export async function fetchAllActiveTasks(
  repository: Pick<ClioRepository, 'queryTasks'>,
  signal?: AbortSignal,
  options: FetchActiveTasksOptions = {},
): Promise<TaskPage> {
  const seen = new Set<string>();
  const tasks: TaskSnapshot[] = [];
  const maxPages = options.maxPages ?? MAX_ACTIVE_TASK_PAGES;
  let cursor: string | undefined = options.cursor;
  let total: number | null = null;
  let revision = 0;
  for (let i = 0; i < maxPages; i += 1) {
    const page = await repository.queryTasks(
      { cursor, activeOnly: true, order: 'newest', limit: TASK_RAW_PAGE_LIMIT },
      signal,
    );
    if (i === 0) {
      total = page.total;
      revision = page.revision;
    }
    for (const task of page.tasks) {
      if (seen.has(task.handle)) continue;
      seen.add(task.handle);
      tasks.push(task);
    }
    const next = page.cursor ?? undefined;
    if (!next || next === cursor || page.tasks.length === 0) {
      cursor = undefined;
      break;
    }
    cursor = next;
  }
  return {
    tasks,
    total,
    cursor: cursor ?? null,
    revision,
  };
}

function isActiveQuestionTask(run: TaskSnapshot): boolean {
  return (
    run.kind === 'Question' &&
    !run.terminal_at &&
    !['completed', 'failed', 'cancelled', 'stopped'].includes(run.status)
  );
}

/** Whether a raw task appears as its own row in the Runs list (not folded under a parent). */
export function isTopLevelRun(run: TaskSnapshot): boolean {
  return (
    isRemoteOrRelayJob(run) ||
    isActiveQuestionTask(run) ||
    !(
      (run.kind === 'Code' ||
        run.kind === 'Shell' ||
        run.kind === 'Question' ||
        run.kind === 'MCP') &&
      run.owner.parent_handle
    )
  );
}

const ACTIVE_OR_WAITING_TASK_STATES = new Set<RunState>([
  'running',
  'recovering',
  'stopping',
  'cancellation_requested',
  'pause_requested',
  'waiting_user',
  'waiting_permission',
]);

/** Whether a task snapshot belongs to Activity's settled Recent history rather than active work. */
export function isRecentActivityTask(task: TaskSnapshot): boolean {
  if (!isTopLevelRun(task) || jobFromTask(task)) return false;
  return !ACTIVE_OR_WAITING_TASK_STATES.has(taskState(task));
}

export type TaskPageOrder = 'oldest' | 'newest' | 'finished';

export interface FetchVisibleTasksPageOptions {
  cursor?: string;
  activeOnly?: boolean;
  order?: TaskPageOrder;
  /**
   * Predicate selecting which tasks count toward the page's visible-row target
   * (defaults to `isTopLevelRun`). Callers interested in settled history (such as
   * Activity's Recent list) can count non-active top-level runs so an active
   * backlog does not starve the first page.
   */
  countTask?: (task: TaskSnapshot) => boolean;
  targetCount?: number;
}

/**
 * Fetch enough raw `/v1/tasks/query` pages to accumulate a batch of visible top-level
 * runs, so routine child tool calls never push finished runs off the Runs list.
 */
export async function fetchVisibleTasksPage(
  repository: Pick<ClioRepository, 'queryTasks'>,
  options: FetchVisibleTasksPageOptions,
  signal?: AbortSignal,
): Promise<TaskPage> {
  const seen = new Set<string>();
  const tasks: TaskSnapshot[] = [];
  const countTask = options.countTask ?? isTopLevelRun;
  const targetCount = options.targetCount ?? TARGET_VISIBLE_RUNS;
  const order = options.order ?? 'newest';
  let visibleCount = 0;
  let cursor = options.cursor;
  let total: number | null = null;
  let revision = 0;
  for (let i = 0; i < MAX_RAW_PAGES_PER_STEP; i += 1) {
    const page = await repository.queryTasks(
      { cursor, activeOnly: options.activeOnly, order, limit: TASK_RAW_PAGE_LIMIT },
      signal,
    );
    if (i === 0) {
      total = page.total;
      revision = page.revision;
    }
    for (const task of page.tasks) {
      if (seen.has(task.handle)) continue;
      seen.add(task.handle);
      tasks.push(task);
      if (countTask(task)) visibleCount += 1;
    }
    const next = page.cursor ?? undefined;
    if (!next || next === cursor || page.tasks.length === 0) {
      cursor = undefined;
      break;
    }
    cursor = next;
    if (visibleCount >= targetCount) break;
  }
  return {
    tasks,
    total,
    cursor: cursor ?? null,
    revision,
  };
}

/**
 * Narrowly recognize an older server rejecting `order=finished` on `/v1/tasks/query`
 * (FastAPI 422 Literal validation or 400 order error) without swallowing real
 * failures (5xx, auth, network, or cursor errors).
 */
export function isUnsupportedFinishedOrderError(error: unknown): boolean {
  if (!(error instanceof TransportError)) return false;
  let detailsText = '';
  if (typeof error.details === 'string') {
    detailsText = error.details;
  } else if (error.details !== undefined) {
    try {
      detailsText = JSON.stringify(error.details);
    } catch {
      detailsText = '';
    }
  }
  const text = `${error.message} ${detailsText}`;
  if (error.status === 422) {
    // FastAPI's Literal validation error returns an array `detail` that the
    // transport decodes to the generic status line, or a validation payload
    // referencing `order` / `finished`.
    if (!error.code && /^Request failed with 422\b/i.test(error.message)) return true;
    return /\border\b|\bfinished\b|literal_error|validation/i.test(text);
  }
  if (error.status === 400) {
    return /\border\b|\bfinished\b/i.test(text);
  }
  return false;
}

export type RecentTasksPage = TaskPage & { order: 'finished' | 'newest' };

export interface FetchRecentActivityTasksOptions {
  cursor?: string;
  order?: 'finished' | 'newest';
  targetCount?: number;
  onFallbackToNewest?: () => void;
}

/**
 * Fetch one page of Activity's Recent finished/failed tasks using `order=finished`
 * when supported, falling back to `order=newest` only on page 1 when an older
 * server explicitly rejects `order=finished`. Returns the effective `order`
 * alongside `cursor` so continuation pages always pair cursor and order cleanly.
 */
export async function fetchRecentActivityTasksPage(
  repository: Pick<ClioRepository, 'queryTasks'>,
  options: FetchRecentActivityTasksOptions,
  signal?: AbortSignal,
): Promise<RecentTasksPage> {
  const requestedOrder = options.order ?? 'finished';
  try {
    const page = await fetchVisibleTasksPage(
      repository,
      {
        cursor: options.cursor,
        activeOnly: false,
        order: requestedOrder,
        countTask: isRecentActivityTask,
        targetCount: options.targetCount,
      },
      signal,
    );
    return { ...page, order: requestedOrder };
  } catch (error) {
    if (
      requestedOrder === 'finished' &&
      !options.cursor &&
      isUnsupportedFinishedOrderError(error)
    ) {
      options.onFallbackToNewest?.();
      const fallbackPage = await fetchVisibleTasksPage(
        repository,
        {
          cursor: undefined,
          activeOnly: false,
          order: 'newest',
          countTask: isRecentActivityTask,
          targetCount: options.targetCount,
        },
        signal,
      );
      return { ...fallbackPage, order: 'newest' };
    }
    throw error;
  }
}

export function buildRows(
  runs: readonly TaskSnapshot[],
  sessions: readonly Session[],
  workspaces: readonly Workspace[],
  options?: { includeChildTasks?: boolean },
): RunRow[] {
  const labels = workspaceLabels(workspaces);
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const sessionsAwaitingAnswer = new Set<string>();
  for (const run of runs) {
    if (
      run.kind === 'Question' &&
      !run.terminal_at &&
      run.owner.session_id &&
      !['completed', 'failed', 'cancelled', 'stopped'].includes(run.status)
    ) {
      sessionsAwaitingAnswer.add(run.owner.session_id);
    }
  }
  const topLevelRuns = options?.includeChildTasks
    ? [...runs]
    : runs.filter(isTopLevelRun);
  const sessionsWithActiveQuestion = new Set<string>();
  const parentsWithActiveQuestion = new Set<string>();
  const parentsWithRelayJobChildren = new Set<string>();
  for (const run of topLevelRuns) {
    if (isActiveQuestionTask(run)) {
      if (run.owner.session_id) sessionsWithActiveQuestion.add(run.owner.session_id);
      if (run.owner.parent_handle) parentsWithActiveQuestion.add(run.owner.parent_handle);
    }
    if (run.owner.parent_handle && run.handle.includes(':job:') && jobFromTask(run)) {
      parentsWithRelayJobChildren.add(run.owner.parent_handle);
    }
  }
  const rows: RunRow[] = topLevelRuns.map((run) => {
    const targetSessionId = run.owner.session_id;
    const targetSession = targetSessionId ? sessionsById.get(targetSessionId) : undefined;
    const workspaceId = targetSession?.workspace_id;
    const workspaceLabelFields = workspaceId
      ? (labels.get(workspaceId) ?? {
          name: t`${ph({ workspace: capitalize(vocab.workspace) })} unavailable`,
          qualifiers: [],
        })
      : { name: t`${ph({ workspace: capitalize(vocab.workspace) })} unavailable`, qualifiers: [] };
    const statusDetail = ['failed', 'task_state_uncertain'].includes(run.status)
      ? run.progress.message || undefined
      : undefined;
    const baseState = taskState(run);
    // An active Question task already appears in "Needs you"; do not duplicate it
    // by also placing its parent Session in "Needs you". Non-Session operations
    // (such as a relay install waiting on a decision) keep their waiting state so
    // they appear under "Needs you" rather than as Idle under Recent.
    const hasOwnQuestionRow = Boolean(
      targetSessionId && sessionsWithActiveQuestion.has(targetSessionId),
    );
    const hasChildQuestionRow =
      run.kind === 'Session' && parentsWithActiveQuestion.has(run.handle);
    const state: RunState =
      hasChildQuestionRow &&
      (baseState === 'waiting_user' || baseState === 'waiting_permission' || baseState === 'queued')
        ? 'yielded'
        : run.kind === 'Session' &&
            !run.terminal_at &&
            !hasOwnQuestionRow &&
            (baseState === 'yielded' || baseState === 'completed')
          ? targetSession?.state === 'waiting_user' || targetSession?.state === 'waiting_permission'
            ? targetSession.state
            : targetSessionId && sessionsAwaitingAnswer.has(targetSessionId)
              ? 'waiting_user'
              : baseState
          : baseState;
    const job = jobFromTask(run);
    const parentHandle = run.owner.parent_handle || undefined;
    const isRelayJobChild = Boolean(job && parentHandle && run.handle.includes(':job:'));
    const parsedJobSpan =
      job?.started_at && job?.ended_at
        ? Date.parse(job.ended_at) - Date.parse(job.started_at)
        : Number.NaN;
    const jobDurationMs =
      job?.duration_s != null && Number.isFinite(job.duration_s)
        ? job.duration_s * 1000
        : Number.isFinite(parsedJobSpan) && parsedJobSpan >= 0
          ? parsedJobSpan
          : undefined;
    return {
      handleId: run.handle,
      taskKind: run.kind,
      progress: run.progress,
      assignment: run.description_missing
        ? t`Assignment description unavailable`
        : (run.description ?? undefined),
      ownerSessionId: run.owner.session_id,
      cancelRequested: Boolean(run.cancellation_requested_at),
      cancellable: run.supported_actions.includes('cancel'),
      taskId: run.handle,
      label: runName(run, targetSession, {
        omitJobId: parentsWithRelayJobChildren.has(run.handle),
      }),
      state,
      reportedStatus: run.raw_status || run.status,
      statusReason: conciseReason(statusDetail),
      statusDetail,
      source: ['Session', 'Subagent'].includes(run.kind) ? 'agent_task' : 'mcp_task',
      host: run.backend?.server || '',
      placement: run.backend?.placement || 'local',
      workspaceLabel: workspaceLabelText(workspaceLabelFields),
      workspaceLabelFields,
      workspaceId,
      targetSessionId,
      updatedAt: run.updated_at,
      createdAt: run.created_at || undefined,
      terminalAt: run.terminal_at || undefined,
      parentHandle,
      isRelayJobChild,
      jobOutcome: job?.outcome ?? undefined,
      jobId: job?.job_id != null ? String(job.job_id) : undefined,
      jobIndex: job?.job_index ?? undefined,
      jobDurationMs,
      turn: positiveTaskTurn(run.turn),
      task: run,
    };
  });
  return disambiguateSessionRunLabels(deduplicateActiveQuestions(rows));
}

/**
 * Keep one row per pending question in a conversation so a question recorded
 * under both its ask handle and a session-scoped question task never appears twice.
 */
function deduplicateActiveQuestions(rows: RunRow[]): RunRow[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (row.taskKind !== 'Question' || row.state !== 'waiting_user') return true;
    const key = `${row.ownerSessionId ?? ''}\0${row.label.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * When multiple conversation runs share the same label (for example a resent
 * prompt or empty description), append a short clock time or turn number so
 * rows stay distinguishable in the Runs list.
 */
function disambiguateSessionRunLabels(rows: RunRow[]): RunRow[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.taskKind !== 'Session') continue;
    const key = `${row.ownerSessionId ?? ''}\0${row.label}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const seenAtTime = new Map<string, number>();
  return rows.map((row) => {
    if (row.taskKind !== 'Session') return row;
    const key = `${row.ownerSessionId ?? ''}\0${row.label}`;
    if ((counts.get(key) ?? 0) <= 1) return row;
    const stamp = row.createdAt || row.updatedAt;
    const clock = stamp ? formatClockTime(stamp) : '';
    const timeKey = `${key}\0${clock}`;
    const index = (seenAtTime.get(timeKey) ?? 0) + 1;
    seenAtTime.set(timeKey, index);
    if (clock && index === 1) {
      return { ...row, label: `${row.label} (${clock})` };
    }
    if (clock) {
      return { ...row, label: `${row.label} (${clock}, #${index})` };
    }
    return { ...row, label: `${row.label} (#${index})` };
  });
}

const SHELLS = new Set(['bash', 'sh', 'zsh', 'powershell', 'pwsh', 'cmd', 'shell']);

const GENERIC_CONVERSATION_LABELS = new Set([
  'new conversation',
  'conversation',
  'session',
  'unnamed task',
]);

const RAW_SESSION_ID_PATTERN = /^(?:session[\s_:-]+[a-z0-9_-]{4,}|sess_[a-z0-9_-]+)$/iu;

function isGenericOrRawSessionLabel(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  return (
    GENERIC_CONVERSATION_LABELS.has(normalized.toLowerCase()) ||
    RAW_SESSION_ID_PATTERN.test(normalized)
  );
}

/**
 * Resolve a human-readable run name: prefer the conversation's title or what
 * the run did over raw session identifiers like "session 909ac8".
 */
export function humanRunLabel(
  rawLabel: string | undefined,
  options: {
    kind?: string;
    sessionTitle?: string;
    description?: string;
    fallback?: string;
  } = {},
): string {
  const label = stripInlineMarkdown((rawLabel ?? '').trim());
  const sessionTitle = options.sessionTitle?.trim()
    ? stripInlineMarkdown(options.sessionTitle.trim())
    : undefined;
  const description = options.description?.trim()
    ? stripInlineMarkdown(options.description.trim())
    : undefined;
  const isSessionLike = options.kind === 'Session' || RAW_SESSION_ID_PATTERN.test(label);

  if (isSessionLike && isGenericOrRawSessionLabel(label)) {
    if (sessionTitle && !isGenericOrRawSessionLabel(sessionTitle)) return sessionTitle;
    if (description && !isGenericOrRawSessionLabel(description)) {
      return truncate(description, 80);
    }
    return options.fallback ?? t`Conversation reply`;
  }

  if (!label) {
    if (sessionTitle && !isGenericOrRawSessionLabel(sessionTitle)) return sessionTitle;
    if (description && !isGenericOrRawSessionLabel(description)) return truncate(description, 80);
    return options.fallback ?? t`Unnamed task`;
  }
  if (SHELLS.has(label.toLowerCase())) return t`Run command`;
  return TOOL_OPERATIONS[label]?.action ?? TOOL_OPERATIONS[`fs_${label}`]?.action ?? label;
}

/** Whether a task snapshot represents a scheduled-work execution. */
export function isScheduledTask(
  task?: Pick<TaskSnapshot, 'tool' | 'invocation_id'>,
): boolean {
  return task?.tool === 'schedule' || Boolean(task?.invocation_id?.startsWith('schedule:'));
}

/**
 * A run's name as the person reads it: a scheduled run uses its instruction,
 * a conversation run uses the conversation's current title when available; a
 * shell or built-in tool reported by its id ("bash", "write_file") takes its
 * operation's name; anything else keeps the label its producer gave it.
 */
function runName(
  run: TaskSnapshot,
  targetSession?: Session,
  options?: { omitJobId?: boolean },
): string {
  if (isScheduledTask(run)) {
    const instruction = run.description_missing ? undefined : run.description?.trim();
    if (instruction && !isGenericOrRawSessionLabel(instruction)) {
      const firstLine = stripInlineMarkdown(instruction.split(/\r?\n/u)[0]?.trim() || instruction);
      return truncate(firstLine, 80);
    }
    const rawLabel = run.label?.trim();
    if (
      rawLabel &&
      rawLabel !== targetSession?.title?.trim() &&
      !isGenericOrRawSessionLabel(rawLabel)
    ) {
      return truncate(stripInlineMarkdown(rawLabel), 80);
    }
    return t`Automation`;
  }
  if (run.kind === 'Session') {
    const wake = run.wake_trigger?.trim();
    if (wake && !isGenericOrRawSessionLabel(wake)) {
      const firstLine = stripInlineMarkdown(wake.split(/\r?\n/u)[0]?.trim() || wake);
      return truncate(firstLine, 80);
    }
    const prompt = run.description_missing ? undefined : run.description?.trim();
    if (prompt && !isGenericOrRawSessionLabel(prompt)) {
      const firstLine = stripInlineMarkdown(prompt.split(/\r?\n/u)[0]?.trim() || prompt);
      return truncate(firstLine, 80);
    }
  }
  const job = jobFromTask(run);
  if (job) {
    const jobLabel =
      job.label?.trim() ||
      job.components
        .map((component) => component.label?.trim() || component.id?.trim())
        .filter((name): name is string => Boolean(name))
        .join(', ');
    if (jobLabel) {
      return job.job_id && !options?.omitJobId ? `${jobLabel} (#${job.job_id})` : jobLabel;
    }
  }
  return humanRunLabel(run.label, {
    kind: run.kind,
    sessionTitle: targetSession?.title,
    description: run.description_missing ? undefined : (run.description ?? undefined),
  });
}

function taskState(task: TaskSnapshot): RunState {
  if (task.terminal_at || task.status === 'task_state_uncertain')
    return operationalRunStateSchema.parse(task.status);
  if (task.cancellation_requested_at) return 'cancellation_requested';
  if (task.kind === 'Question' || task.status === 'input_required') return 'waiting_user';
  const job = jobFromTask(task);
  if (job?.phase === 'queued') return 'queued';
  const activity: Record<string, string> = {
    busy: 'running',
    executing: 'running',
    cancelling: 'cancellation_requested',
    waiting_for_input: 'waiting_user',
    idle: 'yielded',
  };
  return operationalRunStateSchema.parse(activity[task.activity] ?? (task.activity || task.status));
}

// Pure indexing keeps transcript-derived flow identity deterministic and testable.
/**
 * Keep only what the Flows view reads from a scanned conversation: its workflow
 * tool calls. The scan reads whole transcripts (no tools-only route yet), so the
 * cache holds this projection instead of every message of every scanned session.
 */
export function retainFlowTools(transcript: TranscriptSnapshot): TranscriptSnapshot {
  return {
    cursor: transcript.cursor,
    next_cursor: transcript.next_cursor,
    messages: [],
    tools: transcript.tools.filter((tool) => Boolean(flowToolDescriptor(tool))),
    tasks: [],
    subagents: [],
    artifacts: [],
    surfaces: [],
  };
}

export function buildFlowRows(
  transcripts: readonly TranscriptSnapshot[],
  sessions: readonly Session[],
  workspaces: readonly Workspace[],
  tasks: readonly TaskSnapshot[] = [],
): RunRow[] {
  const labels = workspaceLabels(workspaces);
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  return transcripts.flatMap((transcript) =>
    Object.values(transcript.tools).flatMap((tool): RunRow[] => {
      const flow = flowToolDescriptor(tool);
      if (!flow) return [];
      const session = sessionsById.get(tool.session_id);
      const workspaceId = session?.workspace_id;
      const task = flow.handle ? tasks.find((row) => row.handle === flow.handle) : undefined;
      const state: RunState = flow.refusal
        ? 'failed'
        : task
          ? taskState(task)
          : flow.handle
            ? 'unknown'
            : tool.state === 'failed'
              ? 'failed'
              : 'queued';
      const workspaceLabelFields = workspaceId
        ? (labels.get(workspaceId) ?? {
            name: t`${ph({ workspace: capitalize(vocab.workspace) })} unavailable`,
            qualifiers: [],
          })
        : {
            name: t`${ph({ workspace: capitalize(vocab.workspace) })} unavailable`,
            qualifiers: [],
          };
      return [
        {
          handleId: flow.handle ?? tool.id,
          taskId: flow.handle ?? tool.id,
          taskKind: task?.kind,
          label: t`${ph({ flow: flow.label })} run`,
          state,
          reportedStatus: task ? task.raw_status || task.status : (flow.refusal?.reason ?? state),
          statusReason: flow.refusal
            ? conciseReason(flow.refusal.message)
            : flow.handle && !task
              ? t`The flow task status is not loaded.`
              : !flow.handle
                ? t`The flow has not been accepted yet.`
                : undefined,
          source: 'flow',
          host: t`Flow`,
          placement: flow.flow,
          workspaceLabel: workspaceLabelText(workspaceLabelFields),
          workspaceLabelFields,
          workspaceId,
          targetSessionId: tool.session_id,
          updatedAt:
            task?.updated_at || tool.completed_at || tool.started_at || session?.updated_at || '',
          flowHandle: flow.handle,
          createdAt: task?.created_at || tool.started_at || undefined,
          terminalAt: task?.terminal_at || tool.completed_at || undefined,
          cancellable: task?.supported_actions.includes('cancel'),
          ownerSessionId: task?.owner.session_id,
          turn: positiveTaskTurn(task?.turn),
          task,
        },
      ];
    }),
  );
}
