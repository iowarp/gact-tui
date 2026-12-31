import type { RunState } from '@clio/core/v3';
import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { clioStatusLabel } from '@clio/view-kit/react/status';
import { codeSessionRoute } from '@/components/clio/code/code-api';
import { isCodeExternalAgentSession } from '@/lib/external-agents';
import { useLiveStore } from '@/store/live-store';
import { isScheduledTask, type RunRow } from '@/routes/runs-rows';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatCompactRelativeTime } from '@/lib/relative-time';
import { t } from '@lingui/core/macro';

/** The width of the hover action column every run row reserves. */
export const RUN_ACTIONS_WIDTH = 48;

export function runConversationHref(row: RunRow, withFlow = true): string | undefined {
  if (!row.targetSessionId) return undefined;
  const cachedSession = useLiveStore.getState().entities.sessions[row.targetSessionId];
  if (cachedSession && isCodeExternalAgentSession(cachedSession.metadata)) {
    return codeSessionRoute(row.targetSessionId);
  }
  if (!row.workspaceId) return undefined;
  const base = `/workspaces/${encodeURIComponent(row.workspaceId)}/sessions/${encodeURIComponent(row.targetSessionId)}`;
  return withFlow && row.flowHandle ? `${base}?flow=${encodeURIComponent(row.flowHandle)}` : base;
}

/** The backend's task kind as a reader names it; a kind added later reads as reported. */
export function runKindName(kind: string, row?: Pick<RunRow, 'task'>): string {
  if (isScheduledTask(row?.task)) return t`Automation`;
  switch (kind) {
    case 'Subagent':
      return t`Subagent`;
    case 'Shell':
      return t`Shell`;
    case 'Session':
      return t`Conversation`;
    case 'Schedule':
      return t`Automation`;
    case 'Flow':
      return t`Flow`;
    case 'Question':
      return t`Question`;
    case 'Code':
      return t`Script`;
    case 'MCP':
      return t`Tool`;
    case 'Download':
      return t`Download`;
    case 'Indexing':
      return t`Indexing`;
    case 'ComputeSignIn':
      return t`Compute`;
    default:
      return kind;
  }
}

export type RunGroup = 'needs-you' | 'running' | 'queued' | 'recent' | 'earlier';

export function runGroupLabel(group: RunGroup): string {
  switch (group) {
    case 'needs-you':
      return t`Needs you`;
    case 'running':
      return t`Running`;
    case 'queued':
      return t`Queued`;
    case 'recent':
      return t`Recent`;
    case 'earlier':
      return t`Earlier`;
  }
}

const SETTLED: readonly RunState[] = ['completed', 'failed', 'cancelled', 'interrupted'];
const RECENT_WINDOW_MS = 60 * 60 * 1000;

const NEEDS_YOU: readonly RunState[] = [
  'failed',
  'interrupted',
  'waiting_permission',
  'waiting_user',
  'task_state_uncertain',
  'recovery_required',
];

/** The same states as the "Needs attention" filter, plus recovery required. */
export function runGroup(
  state: RunState,
  updatedAt?: string,
  now: number = Date.now(),
): RunGroup {
  if (NEEDS_YOU.includes(state)) return 'needs-you';
  if (state === 'queued') return 'queued';
  if (SETTLED.includes(state) || state === 'yielded' || state === 'stopped') {
    const at = updatedAt ? Date.parse(updatedAt) : Number.NaN;
    if (!Number.isNaN(at) && now - at < RECENT_WINDOW_MS) return 'recent';
    return 'earlier';
  }
  return 'running';
}

/** "Now", "4m", "3h", "Tue", "Mar 3": shared compact relative age across all lists. */
export function compactWhen(iso: string, now: number = Date.now()): string {
  return formatCompactRelativeTime(iso, now);
}

/** A stop was asked for and the run has not settled yet. */
export function runCancelPending(row: Pick<RunRow, 'state'>, cancelRequested: boolean): boolean {
  return cancelRequested && !SETTLED.includes(row.state);
}

export function runStateLabel(
  row: Pick<RunRow, 'state' | 'computeSignInSiteId' | 'jobOutcome'>,
  cancelRequested: boolean,
): string {
  if (row.computeSignInSiteId) return t`Sign-in needed`;
  if (row.state === 'completed' && row.jobOutcome === 'needs_decision') {
    return t`Done, decision needed`;
  }
  return runCancelPending(row, cancelRequested)
    ? t`Cancellation requested`
    : clioStatusLabel(row.state);
}

/** The mark tone and the one word a run's state column shows, resolved in the active locale. */
export function runLook(
  row: Pick<RunRow, 'state' | 'computeSignInSiteId' | 'jobOutcome'>,
): { tone: StatusTone; word: string } {
  if (row.computeSignInSiteId) {
    return { tone: 'waiting', word: t({ message: 'Sign in', context: 'run state' }) };
  }
  if (row.state === 'completed' && row.jobOutcome === 'needs_decision') {
    return { tone: 'success', word: t({ message: 'Done, question', context: 'run state' }) };
  }
  switch (row.state) {
    case 'running':
      return { tone: 'running', word: t({ message: 'Running', context: 'run state' }) };
    case 'recovering':
      return { tone: 'running', word: t({ message: 'Recovering', context: 'run state' }) };
    case 'stopping':
    case 'cancellation_requested':
      return { tone: 'running', word: t({ message: 'Stopping', context: 'run state' }) };
    case 'pause_requested':
      return { tone: 'waiting', word: t({ message: 'Pausing', context: 'run state' }) };
    case 'paused':
      return { tone: 'stopped', word: t({ message: 'Paused', context: 'run state' }) };
    case 'queued':
      return { tone: 'idle', word: t({ message: 'Queued', context: 'run state' }) };
    case 'waiting_user':
      return { tone: 'waiting', word: t({ message: 'Reply', context: 'run state' }) };
    case 'waiting_permission':
      return { tone: 'waiting', word: t({ message: 'Approve', context: 'run state' }) };
    case 'task_state_uncertain':
    case 'recovery_required':
      return { tone: 'warning', word: t({ message: 'Inspect', context: 'run state' }) };
    case 'completed':
      return { tone: 'success', word: t({ message: 'Done', context: 'run state' }) };
    case 'failed':
      return { tone: 'error', word: t({ message: 'Failed', context: 'run state' }) };
    case 'cancelled':
      return { tone: 'stopped', word: t({ message: 'Cancelled', context: 'run state' }) };
    case 'interrupted':
      return { tone: 'stopped', word: t({ message: 'Halted', context: 'run state' }) };
    case 'stopped':
      return { tone: 'stopped', word: t({ message: 'Stopped', context: 'run state' }) };
    case 'yielded':
      return { tone: 'idle', word: t({ message: 'Idle', context: 'run state' }) };
    default:
      return { tone: 'info', word: clioStatusLabel(row.state) };
  }
}

/** States in which a run is working now. */
export const RUNNING_STATES: readonly RunRow['state'][] = [
  'running',
  'recovering',
  'stopping',
  'cancellation_requested',
  'pause_requested',
];

/** States in which an open run is waiting on a person (question or approval), not executing. */
export const WAITING_USER_STATES: readonly RunRow['state'][] = [
  'waiting_user',
  'waiting_permission',
];

/** Time since a run started, as its state word says it. */
export function elapsedSince(from: string | undefined, to: number): string | undefined {
  const at = from ? Date.parse(from) : Number.NaN;
  if (Number.isNaN(at) || to < at) return undefined;
  const span = to - at;
  // Past a minute the word names whole minutes only: "running 4m", "1h 4m".
  return formatDuration(span < 60_000 ? span : Math.floor(span / 60_000) * 60_000, 'elapsed');
}
