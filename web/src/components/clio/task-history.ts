import type {
  AsyncProcess,
  ExecutionProvenanceResult,
  Message,
  Run,
  SubagentRun,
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
  subagents?: readonly SubagentRun[];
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

function splitReferenceTokens(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed) return [];
  const tokens = [trimmed];
  if (trimmed.includes('~')) {
    for (const part of trimmed.split('~')) {
      const piece = part.trim();
      if (piece && piece !== trimmed) tokens.push(piece);
    }
  }
  return tokens;
}

/** All invocation and parent-turn reference tokens carried by a process, without prefix assumptions. */
function processReferenceTokens(process: AsyncProcess): string[] {
  const invocation = (process as { invocation_id?: unknown }).invocation_id;
  const tokens = [
    ...splitReferenceTokens(invocation),
    ...splitReferenceTokens(process.parent_turn_id),
  ];
  return Array.from(new Set(tokens));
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

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : ms;
}

/** Authoritative server-authored `/clear` command receipt (never inferred from user text). */
function isClearCommandReceipt(message: Message): boolean {
  if (message.role !== 'assistant') return false;
  const meta = message.metadata;
  if (!meta || meta.synthetic !== 'command_result') return false;
  const command =
    typeof meta.command === 'string'
      ? meta.command
      : typeof meta.command_name === 'string'
        ? meta.command_name
        : undefined;
  return Boolean(command && command.replace(/^\//u, '').trim().toLowerCase() === 'clear');
}

function loadedClearReceiptMs(messages: readonly Message[]): number | undefined {
  let latest: number | undefined;
  for (const message of messages) {
    if (!isClearCommandReceipt(message)) continue;
    const ms = parseTimestampMs(message.completed_at ?? message.created_at);
    if (ms !== undefined && (latest === undefined || ms > latest)) {
      latest = ms;
    }
  }
  return latest;
}

/** Distinct delegated child session id, never the parent session's shared `owner_session_id`. */
function distinctChildSessionId(process: AsyncProcess, sessionId?: string): string | undefined {
  const parentId = sessionId || process.parent_session_id?.trim() || undefined;
  const childId = process.child_session_id?.trim() || undefined;
  if (childId && childId !== parentId) return childId;
  if (isDelegatedChildProcess(process, sessionId)) {
    const ownerId = process.owner_session_id?.trim() || undefined;
    if (ownerId && ownerId !== parentId) return ownerId;
  }
  return undefined;
}

function matchesLineageOwner(
  process: AsyncProcess,
  provenance: ExecutionProvenanceResult,
  sessionId?: string,
): boolean {
  const lineage = provenance.session_lineage ?? [];
  if (!lineage.length) return false;
  const handle = asyncProcessHandle(process);
  const distinctChildId = distinctChildSessionId(process, sessionId);
  return lineage.some(
    (owner) =>
      (Boolean(owner.task_id) && (owner.task_id === process.id || owner.task_id === handle)) ||
      (Boolean(distinctChildId) && owner.session_id === distinctChildId),
  );
}

function matchesActiveProvenanceSpan(
  process: AsyncProcess,
  tokens: readonly string[],
  provenance: ExecutionProvenanceResult,
  sessionId?: string,
): boolean {
  const spans = provenance.spans ?? [];
  if (!spans.length) return false;
  const handle = asyncProcessHandle(process);
  const distinctChildId = distinctChildSessionId(process, sessionId);
  const tokenSet = new Set(tokens);
  return spans.some((span) => {
    if (span.task_id && (span.task_id === process.id || span.task_id === handle)) return true;
    if (
      distinctChildId &&
      (span.session_id === distinctChildId || span.owner_session_id === distinctChildId)
    ) {
      return true;
    }
    if (span.invocation_id && tokenSet.size > 0) {
      for (const spanToken of splitReferenceTokens(span.invocation_id)) {
        if (tokenSet.has(spanToken)) return true;
      }
    }
    return false;
  });
}

function collectRetainedTranscriptRefs(
  messages: readonly Message[],
  tools: readonly ToolInvocation[],
  runs: readonly Run[],
  subagents: readonly SubagentRun[],
  clearedAtMs: number | undefined,
): {
  retainedIds: Set<string>;
  postClearRetainedIds: Set<string>;
  retainedChildIds: Set<string>;
} {
  const retainedIds = new Set<string>();
  const postClearRetainedIds = new Set<string>();
  const retainedChildIds = new Set<string>();

  const addRetainedId = (value: unknown, isPostClear: boolean) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    retainedIds.add(trimmed);
    if (isPostClear) postClearRetainedIds.add(trimmed);
  };

  for (const tool of tools) {
    const toolMs = parseTimestampMs(tool.started_at ?? tool.completed_at);
    const postClear = clearedAtMs === undefined || (toolMs !== undefined && toolMs >= clearedAtMs);
    addRetainedId(tool.id, postClear);
  }
  for (const run of runs) {
    const runMs = parseTimestampMs(run.started_at ?? run.completed_at);
    const postClear = clearedAtMs === undefined || (runMs !== undefined && runMs >= clearedAtMs);
    addRetainedId(run.id, postClear);
  }
  for (const subagent of subagents) {
    if (subagent.id) retainedChildIds.add(subagent.id);
    if (subagent.child_session_id) retainedChildIds.add(subagent.child_session_id);
  }
  for (const message of messages) {
    const messageMs = parseTimestampMs(message.created_at);
    const postClear =
      clearedAtMs === undefined || (messageMs !== undefined && messageMs >= clearedAtMs);
    addRetainedId(message.id, postClear);
    addRetainedId(message.turn_id, postClear);
    addRetainedId(message.run_id, postClear);
    for (const block of message.blocks) {
      if (block.type === 'tool') {
        addRetainedId(block.tool_id, postClear);
      } else if (block.type === 'task') {
        addRetainedId(block.task_id, postClear);
      } else if (block.type === 'subagent' || block.type === 'agent_message') {
        if (block.subagent_id) retainedChildIds.add(block.subagent_id);
      } else if (block.type === 'injection') {
        addRetainedId(block.call_id, postClear);
        if (Array.isArray(block.metadata?.compacted_message_ids)) {
          for (const id of block.metadata.compacted_message_ids) addRetainedId(id, postClear);
        }
        if (Array.isArray(block.metadata?.kept_message_ids)) {
          for (const id of block.metadata.kept_message_ids) addRetainedId(id, postClear);
        }
      }
    }
  }

  return { retainedIds, postClearRetainedIds, retainedChildIds };
}

/**
 * Keep only finished history items that belong to the current active branch:
 * - exclude direct roots and other parents' tasks
 * - deduplicate against live processes
 * - honor the server's authoritative `in_active_transcript` flag when present
 * - on older servers without `in_active_transcript`, fail closed on unproven
 *   earlier rows while keeping work proven by confirmed active provenance or
 *   loaded retained transcript records accessible
 */
export function filterEligibleHistoryProcesses(
  items: readonly AsyncProcess[],
  context: FinishedWorkBranchContext,
): AsyncProcess[] {
  if (!items.length) return [];
  const {
    sessionId,
    messages,
    tools,
    runs,
    subagents = [],
    executionProvenance,
    liveProcesses = [],
  } = context;
  const hasActiveTranscript = messages.length > 0 || tools.length > 0 || runs.length > 0;
  if (!hasActiveTranscript) return [];

  const liveHandles = new Set(liveProcesses.map(asyncProcessHandle));
  const seen = new Set<string>();
  const clearedAtMs = loadedClearReceiptMs(messages);
  const { retainedIds, postClearRetainedIds, retainedChildIds } = collectRetainedTranscriptRefs(
    messages,
    tools,
    runs,
    subagents,
    clearedAtMs,
  );

  const eligible: AsyncProcess[] = [];
  for (const process of items) {
    const handle = asyncProcessHandle(process);
    if (liveHandles.has(handle) || seen.has(handle)) continue;
    if (isDirectRootProcess(process, sessionId)) continue;
    if (sessionId && process.parent_session_id && process.parent_session_id !== sessionId) continue;

    if (typeof process.in_active_transcript === 'boolean') {
      if (!process.in_active_transcript) continue;
      seen.add(handle);
      eligible.push(process);
      continue;
    }

    const tokens = processReferenceTokens(process);
    const startedMs = parseTimestampMs(process.created_at ?? process.updated_at);
    if (clearedAtMs !== undefined) {
      if (startedMs !== undefined) {
        if (startedMs < clearedAtMs) continue;
      } else {
        const linkedPostClear =
          postClearRetainedIds.has(process.id) ||
          postClearRetainedIds.has(handle) ||
          tokens.some((token) => postClearRetainedIds.has(token));
        if (!linkedPostClear) continue;
      }
    }

    const delegated = isDelegatedChildProcess(process, sessionId);
    let provenEligible = false;

    if (executionProvenance) {
      if (delegated) {
        if (
          !matchesLineageOwner(process, executionProvenance, sessionId) &&
          !matchesActiveProvenanceSpan(process, tokens, executionProvenance, sessionId)
        ) {
          continue;
        }
        provenEligible = true;
      } else if (!executionProvenance.truncated) {
        if (!matchesActiveProvenanceSpan(process, tokens, executionProvenance, sessionId)) {
          continue;
        }
        provenEligible = true;
      }
    }

    if (!provenEligible) {
      const distinctChildId = distinctChildSessionId(process, sessionId);
      const matchesRetained =
        retainedIds.has(process.id) ||
        retainedIds.has(handle) ||
        tokens.some((token) => retainedIds.has(token)) ||
        Boolean(distinctChildId && retainedChildIds.has(distinctChildId));
      if (!matchesRetained) continue;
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
    const tokens = processReferenceTokens(process);
    if (tokens.some((token) => knownToolIds.has(token))) {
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
