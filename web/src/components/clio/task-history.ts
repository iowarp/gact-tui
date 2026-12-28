import type {
  AsyncProcess,
  ExecutionProvenanceResult,
  Message,
  Run,
  ToolInvocation,
} from '@clio/core/v3';
import { isSettledTaskActivity, taskActivity, type TaskActivity } from './task-activity';
export interface TaskPageControls {
  hasMore: boolean;
  pending: boolean;
  loadMore: () => Promise<unknown>;
  history?: {
    /** False leaves lazy history discoverable until its first read settles. */
    loaded?: boolean;
    visible: boolean;
    toggle: () => void;
    items: readonly AsyncProcess[];
    hasMore: boolean;
    pending: boolean;
    loadMore: () => Promise<unknown>;
    error: string;
  };
}

export interface FinishedWorkBranchContext {
  sessionId?: string;
  messages: readonly Message[];
  tools: readonly ToolInvocation[];
  runs: readonly Run[];
  executionProvenance?: ExecutionProvenanceResult;
  liveProcesses?: readonly AsyncProcess[];
}

export function asyncProcessHandle(process: AsyncProcess): string {
  return process.handle ?? process.handle_id ?? process.id;
}

/** Leading tool/message id on a composite invocation or turn reference (`call_x~call_y`). */
export function rootInvocationId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const head = trimmed.split('~')[0]?.trim();
  return head || undefined;
}

/** Root invocation or parent-turn reference carried by an async process record. */
export function processInvocationRef(process: AsyncProcess): string | undefined {
  const invocation = (process as { invocation_id?: unknown }).invocation_id;
  return (
    rootInvocationId(typeof invocation === 'string' ? invocation : undefined) ??
    rootInvocationId(process.parent_turn_id)
  );
}

/**
 * True when a process represents the open conversation's own direct root run
 * rather than delegated child or background work.
 */
export function isDirectRootProcess(process: AsyncProcess, sessionId?: string): boolean {
  const childId = process.child_session_id?.trim() || undefined;
  if (process.task_kind === 'Session' && (!childId || (Boolean(sessionId) && childId === sessionId))) {
    return true;
  }
  if (sessionId && childId === sessionId && !process.flow) {
    return true;
  }
  return false;
}

/** True when a process represents delegated child-session work under this parent. */
export function isDelegatedChildProcess(process: AsyncProcess, sessionId?: string): boolean {
  if (isDirectRootProcess(process, sessionId)) return false;
  const childId = process.child_session_id?.trim() || undefined;
  return (
    process.kind === 'agent' ||
    process.task_kind === 'Subagent' ||
    Boolean(childId && childId !== sessionId)
  );
}

function isClearBoundaryMessage(message: Message): boolean {
  const command =
    typeof message.metadata?.command === 'string'
      ? message.metadata.command
      : typeof message.metadata?.command_name === 'string'
        ? message.metadata.command_name
        : undefined;
  if (command && command.replace(/^\//u, '').toLowerCase() === 'clear') return true;
  if (message.role === 'user') {
    const text = message.blocks
      .filter((block): block is Extract<Message['blocks'][number], { type: 'text' }> => block.type === 'text')
      .map((block) => block.text.trim())
      .join(' ')
      .trim();
    if (text === '/clear') return true;
  }
  return false;
}

function latestClearBoundaryMs(messages: readonly Message[]): number | undefined {
  let latest: number | undefined;
  for (const message of messages) {
    if (!isClearBoundaryMessage(message)) continue;
    const ms = Date.parse(message.completed_at ?? message.created_at);
    if (!Number.isNaN(ms) && (latest === undefined || ms > latest)) {
      latest = ms;
    }
  }
  return latest;
}

function hasCompactionBoundary(messages: readonly Message[]): boolean {
  return messages.some((message) =>
    message.blocks.some((block) => block.type === 'injection' && block.source === 'summarization'),
  );
}

function matchesLineageOwner(
  process: AsyncProcess,
  provenance: ExecutionProvenanceResult,
): boolean {
  const lineage = provenance.session_lineage ?? [];
  if (!lineage.length) return false;
  const handle = asyncProcessHandle(process);
  const childId = process.child_session_id?.trim() || undefined;
  const ownerId = process.owner_session_id?.trim() || undefined;
  return lineage.some(
    (owner) =>
      (Boolean(owner.task_id) && (owner.task_id === process.id || owner.task_id === handle)) ||
      (Boolean(childId) && owner.session_id === childId) ||
      (Boolean(ownerId) && owner.session_id === ownerId),
  );
}

/**
 * Keep only finished history items that belong to the current active branch:
 * - exclude direct roots and other parents' tasks
 * - deduplicate against live processes
 * - refuse to resurrect cleared/rewound tasks (when active provenance is loaded,
 *   delegated children must exist in its active lineage; when provenance is
 *   unavailable, require active transcript evidence unless compacted)
 */
export function filterEligibleHistoryProcesses(
  items: readonly AsyncProcess[],
  context: FinishedWorkBranchContext,
): AsyncProcess[] {
  if (!items.length) return [];
  const { sessionId, messages, tools, runs, executionProvenance, liveProcesses = [] } = context;
  const hasActiveTranscript = messages.length > 0 || tools.length > 0 || runs.length > 0;
  if (!hasActiveTranscript) return [];

  const liveHandles = new Set(liveProcesses.map(asyncProcessHandle));
  const seen = new Set<string>();
  const knownToolIds = new Set(tools.map((tool) => tool.id));
  const knownMessageIds = new Set(messages.map((message) => message.id));
  const clearedAtMs = latestClearBoundaryMs(messages);
  const compacted = hasCompactionBoundary(messages);

  const eligible: AsyncProcess[] = [];
  for (const process of items) {
    const handle = asyncProcessHandle(process);
    if (liveHandles.has(handle) || seen.has(handle)) continue;
    if (isDirectRootProcess(process, sessionId)) continue;
    if (sessionId && process.parent_session_id && process.parent_session_id !== sessionId) continue;

    if (clearedAtMs !== undefined) {
      const startedMs = Date.parse(process.created_at ?? process.updated_at ?? '');
      if (!Number.isNaN(startedMs) && startedMs < clearedAtMs) continue;
    }

    const delegated = isDelegatedChildProcess(process, sessionId);
    if (executionProvenance) {
      if (delegated && !matchesLineageOwner(process, executionProvenance)) continue;
    } else {
      const ref = processInvocationRef(process);
      if (ref && (ref.startsWith('call_') || ref.startsWith('msg_'))) {
        const linked = knownToolIds.has(ref) || knownMessageIds.has(ref);
        if (!linked && !compacted && (knownToolIds.size > 0 || knownMessageIds.size > 0)) {
          continue;
        }
      }
    }

    seen.add(handle);
    eligible.push(process);
  }
  return eligible;
}

/**
 * Finished processes suitable for Activity timeline / rail rows: excludes
 * question tasks and inline or tool-backed MCP rows that already render as
 * transcript tool calls, preventing duplicate rows.
 */
export function filterActivityTimelineHistoryProcesses(
  items: readonly AsyncProcess[],
  context: FinishedWorkBranchContext,
): AsyncProcess[] {
  const knownToolIds = new Set(context.tools.map((tool) => tool.id));
  return filterEligibleHistoryProcesses(items, context).filter((process) => {
    if (process.kind === 'question' || process.task_kind === 'Question') return false;
    if (isDelegatedChildProcess(process, context.sessionId) || process.flow) return true;
    if (process.raw_status === 'inline') return false;
    const ref = processInvocationRef(process);
    if (ref && knownToolIds.has(ref)) {
      return false;
    }
    return true;
  });
}

/** Retain unread/error/continuation states, but omit a verified empty history. */
export function showCompletedWork(
  history: TaskPageControls['history'],
  activity: readonly TaskActivity[] = [],
  eligibleHistoryItems?: readonly AsyncProcess[],
  sessionId?: string,
): boolean {
  const items =
    eligibleHistoryItems ??
    (history?.items.filter((process) => !isDirectRootProcess(process, sessionId)) ?? []);
  return Boolean(
    history &&
      (history.loaded === false ||
        history.hasMore ||
        history.pending ||
        history.error ||
        activity.some(isSettledTaskActivity) ||
        taskActivity(items).some(isSettledTaskActivity)),
  );
}
