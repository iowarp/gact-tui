import {
  PLUGIN_CHANGE_INJECTION_SOURCE,
  childToolInvocations,
  isNestedToolInvocation,
  type Message,
  type MessageBlock,
  type Task,
  type ToolInvocation,
} from '@clio/core/v3';
import { truncate } from '@clio/view-kit/react/format';
import { SUMMARY_TRUNCATE_CHARS } from '@/lib/runtime-limits';
import type { ThoughtSource } from './transcript-reasoning';
import { isParentDelegation } from './parent-delegation';
import { toolShowsDiff } from './declared-diff-key';
import { replyStatesItsEnd } from './reply-ending';
import { textPartSeparator } from './text-part-join';
import { t } from '@lingui/core/macro';

/** A compaction's durable record: its summary, or the notice that it failed. */
export function compactionRecord(
  block: MessageBlock,
): Extract<MessageBlock, { type: 'injection' | 'notice' }> | undefined {
  return (block.type === 'notice' && block.source === 'compaction_failed') ||
    (block.type === 'injection' && block.source === 'summarization')
    ? block
    : undefined;
}

/**
 * One correlated unit of work inside an iteration, carrying the kind so the
 * renderer can place it without a second lookup.
 */
export type ConversationActivity =
  | { kind: 'tool'; id: string; tool: ToolInvocation }
  | { kind: 'task'; id: string; task: Task }
  | {
      kind: 'injection';
      id: string;
      block: Extract<MessageBlock, { type: 'injection' }>;
    }
  | {
      kind: 'subagent';
      id: string;
      block: Extract<MessageBlock, { type: 'subagent' }>;
    }
  | {
      kind: 'agent_message';
      id: string;
      block: Extract<MessageBlock, { type: 'agent_message' }>;
    }
  | {
      kind: 'mcp_app';
      id: string;
      block: Extract<MessageBlock, { type: 'mcp_app' }>;
    }
  /** A file change reported after a call; it belongs to that call's run. */
  | {
      kind: 'diff';
      id: string;
      block: Extract<MessageBlock, { type: 'diff' }>;
    };

export interface ConversationIteration {
  id: string;
  index: number;
  agentId: string;
  thinking: Array<{
    id: string;
    text: string;
    label: string;
    streaming: boolean;
    source?: ThoughtSource;
    startedAt?: string;
    durationMs?: number;
  }>;
  nextThoughts: string[];
  nextThoughtSources?: ThoughtSource[];
  /**
   * Tools and tasks in one lane, in the order the transcript delivered them.
   * A `Task` carries no owning-tool field, so its wire position beside a tool
   * is the only record of what it belongs to; splitting the lane in two would
   * destroy that linkage.
   */
  activity: ConversationActivity[];
  /** Tool projection of {@link activity}, in the same order. */
  tools: ToolInvocation[];
  /** Task projection of {@link activity}, in the same order. */
  tasks: Task[];
  terminal: boolean;
  interrupted: boolean;
  streaming: boolean;
  summary: string;
}

/**
 * The record of a compaction that happened inside the turn -- its summary or
 * its failure notice. It stays at its step: it renders between the iterations
 * before it and the ones after it.
 */
export interface ConversationTurnCompactionRecord {
  /** How many iterations precede the record. */
  afterIteration: number;
  block: Extract<MessageBlock, { type: 'injection' | 'notice' }>;
}

export interface ConversationTurnPresentation {
  iterations: ConversationIteration[];
  compactionRecords: ConversationTurnCompactionRecord[];
  residualBlocks: MessageBlock[];
  /** Every visible boundary in canonical order, including non-process blocks. */
  segments: ConversationTurnSegment[];
}

export type ConversationTurnSegment =
  | { kind: 'iterations'; iterations: ConversationIteration[] }
  | { kind: 'feedback'; message: Message }
  | { kind: 'block'; block: MessageBlock };

/** Build one lossless turn view from the canonical ordered transcript parts. */
export function conversationTurnPresentation(
  message: Message,
  tools: Record<string, ToolInvocation>,
  tasks: Record<string, Task> = {},
  feedback: readonly Message[] = [],
  injections: readonly Message[] = [],
): ConversationTurnPresentation {
  const { iterations, compactionRecords, consumed, segments } = fallbackIterations(
    message,
    tools,
    tasks,
    feedback,
    injections,
  );
  return {
    iterations,
    compactionRecords,
    residualBlocks: message.blocks.filter((block) => !consumed.has(block.id)),
    segments,
  };
}

/**
 * Order a message's parts in canonical chronological sequence.
 *
 * When every block omits `sequence`, wire order is preserved. When some or all
 * blocks carry `sequence`, sequenced blocks sort by ascending `sequence` while
 * any unsequenced blocks (e.g. trailing resource links) stay anchored right
 * after the sequenced block they followed, never suppressing sequence sorting.
 */
function orderMessageBlocks(
  blocks: readonly MessageBlock[],
): Array<{ block: MessageBlock; position: number }> {
  const indexed = blocks.map((block, position) => ({ block, position }));
  if (!indexed.some(({ block }) => block.sequence !== undefined)) return indexed;
  let anchorSeq = -1;
  let subOrder = 0;
  const keyed = indexed.map(({ block, position }) => {
    if (block.sequence !== undefined) {
      anchorSeq = block.sequence;
      subOrder = 0;
      return { block, position, seq: block.sequence, sub: 0 };
    }
    subOrder += 1;
    return { block, position, seq: anchorSeq, sub: subOrder };
  });
  keyed.sort((a, b) => a.seq - b.seq || a.sub - b.sub || a.position - b.position);
  return keyed.map(({ block, position }) => ({ block, position }));
}

function fallbackIterations(
  message: Message,
  tools: Record<string, ToolInvocation>,
  tasks: Record<string, Task>,
  feedback: readonly Message[],
  injections: readonly Message[],
): {
  iterations: ConversationIteration[];
  compactionRecords: ConversationTurnCompactionRecord[];
  consumed: Set<string>;
  segments: ConversationTurnSegment[];
} {
  const iterations: ConversationIteration[] = [];
  const compactionRecords: ConversationTurnCompactionRecord[] = [];
  const consumed = new Set<string>();
  const segments: ConversationTurnSegment[] = [];
  const messageParts = orderMessageBlocks(message.blocks);
  // Standalone harness entries precede this response. Their local sequence values
  // must not be sorted against sequence values from a different message.
  const ordered = [
    ...injections.flatMap((entry) => entry.blocks.map((block, position) => ({ block, position }))),
    ...messageParts,
  ];
  let current = emptyIteration(message, iterations.length);
  let publicThought: string | undefined;
  // Scripts whose own row is not here but whose calls are: one stand-in row each.
  const standIns = new Set<string>();

  const flush = (terminal = false, interrupted = false) => {
    if (!hasIterationContent(current)) return;
    current.tools = current.activity.flatMap((entry) =>
      entry.kind === 'tool' ? [entry.tool] : [],
    );
    current.tasks = current.activity.flatMap((entry) =>
      entry.kind === 'task' ? [entry.task] : [],
    );
    current.terminal = terminal;
    current.interrupted = interrupted;
    current.summary = iterationSummary(
      current.nextThoughts,
      current.tools,
      current.tasks,
      current.terminal,
      current.thinking.at(-1)?.text,
      current.activity.find((entry) => entry.kind === 'subagent')?.block,
    );
    iterations.push(current);
    const last = segments.at(-1);
    if (last?.kind === 'iterations') last.iterations.push(current);
    else segments.push({ kind: 'iterations', iterations: [current] });
    current = emptyIteration(message, iterations.length);
  };

  const insertFeedback = (afterPartId: string) => {
    for (const row of feedback) {
      const delivery = row.metadata?.steer_delivery as { after_part_id?: string } | undefined;
      if (delivery?.after_part_id !== afterPartId) continue;
      flush();
      segments.push({ kind: 'feedback', message: row });
      consumed.add(row.id);
    }
  };
  let previousPartId = '';
  // Prose the agent wrote on both sides of a script's call is one passage once the
  // call moves under its script; split, it would break Markdown spans.
  let joinText: boolean = false;
  let joinThought: boolean = false;
  for (const { block } of ordered) {
    const followsText: boolean = joinText;
    const followsThought: boolean = joinThought;
    joinText = false;
    joinThought = false;
    insertFeedback(previousPartId);
    previousPartId = block.id;
    // Transport-only instructions have no visible boundary to split.
    if (block.type === 'injection' && (block.source === 'tool_use' || block.variants_id)) continue;
    if (isParentDelegation(block)) {
      flush();
      consumed.add(block.id);
      segments.push({ kind: 'block', block });
      continue;
    }
    // A compaction is a transcript boundary, drawn as a divider at its place,
    // never one call inside a folded run.
    const record = compactionRecord(block);
    if (record) {
      flush();
      compactionRecords.push({ afterIteration: iterations.length, block: record });
      consumed.add(block.id);
      segments.push({ kind: 'block', block });
      continue;
    }
    // A plugin change the agent was told about stays visible at its step as a
    // chip, rather than folded into the turn's activity.
    if (block.type === 'injection' && block.source === PLUGIN_CHANGE_INJECTION_SOURCE) {
      flush();
      consumed.add(block.id);
      segments.push({ kind: 'block', block });
      continue;
    }
    // Scheduled-work prompts render their own card in the lane, and what a plugin's behavior
    // gave the agent is a row that names it; all other harness injections (todo reminders,
    // view nudges, assignment control, etc.) are internal harness notices, never rows inside
    // the agent's own tool groups.
    if (block.type === 'injection') {
      if (
        block.source === 'schedule' ||
        block.source === 'scheduled_wake' ||
        (block.source === 'hook' && block.metadata?.behaviors?.length)
      ) {
        if (!alreadyInLane(current, 'injection', block.id)) {
          current.activity.push({ kind: 'injection', id: block.id, block });
        }
      } else {
        joinText = followsText;
        joinThought = followsThought;
      }
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'reasoning') {
      if (!block.streaming && !block.text.trim()) {
        consumed.add(block.id);
        continue;
      }
      publicThought = undefined;
      if (current.nextThoughts.length > 0 || current.activity.length > 0) {
        flush();
      }
      current.thinking.push({
        id: block.id,
        label: reasoningLabel(block.provider_source),
        text: block.text,
        streaming: Boolean(block.streaming),
        startedAt: block.started_at,
        durationMs: block.duration_ms,
        source: {
          messageId: message.id,
          sessionId: message.session_id,
          partId: block.id,
          field: 'text',
        },
      });
      current.streaming ||= Boolean(block.streaming);
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'text' && block.channel === 'next_thought') {
      if (current.activity.length > 0) flush();
      const last = current.nextThoughts.length - 1;
      // Only unshown parts (a script's call, a transport note) can sit between two
      // thoughts of one iteration: they read as one passage, like answer text
      // below, since separate Markdown blocks would break its spans.
      if (last >= 0) {
        const previousText = current.nextThoughts[last] ?? '';
        current.nextThoughts[last] =
          previousText + textPartSeparator(previousText, block.text, followsThought) + block.text;
        current.streaming ||= Boolean(block.streaming);
        consumed.add(block.id);
        joinThought = true;
        continue;
      }
      joinThought = true;
      current.nextThoughts.push(block.text);
      publicThought = block.text;
      (current.nextThoughtSources ??= []).push({
        messageId: message.id,
        sessionId: message.session_id,
        partId: block.id,
        field: 'text',
      });
      current.streaming ||= Boolean(block.streaming);
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'tool') {
      const recorded = tools[block.tool_id];
      // A call whose outcome went unrecorded when its turn ended was cut off with
      // the turn: it reads as stopped, not as an unexplained unknown. A call joined
      // to its execution task carries that task's recorded state, which outlives the turn.
      const turnFinished = Boolean(message.stop_reason || message.completed_at);
      const tool =
        recorded?.state === 'unknown' &&
        !recorded.execution_task &&
        turnFinished
          ? { ...recorded, state: 'cancelled' as const }
          : recorded;
      // An unresolved invocation contributes nothing here; the block stays in the
      // residual lane so its typed unavailable state renders at its own position.
      if (!tool) {
        flush();
        segments.push({ kind: 'block', block });
        continue;
      }
      if (tool.name === 'search_tools') {
        // Tool-catalog loading ("Load tools") is harness plumbing, not an agent tool row.
        consumed.add(block.id);
        joinText = followsText;
        joinThought = followsThought;
        continue;
      }
      if (isNestedToolInvocation(tool, tools)) {
        // A run_code script's call shows under the script's row, not as its own.
        consumed.add(block.id);
        joinText = followsText;
        joinThought = followsThought;
        continue;
      }
      if (tool.parent_call_id) {
        // A script whose row is not loaded here (a background script still calling after
        // its turn ended, or an earlier page of history): its calls gather under one
        // stand-in script row at the first one, never as rows of their own.
        const parentId = tool.parent_call_id;
        consumed.add(block.id);
        if (!standIns.has(parentId)) {
          standIns.add(parentId);
          const standIn = scriptStandIn(tools, parentId, tool);
          current.activity.push({ kind: 'tool', id: parentId, tool: standIn });
          current.streaming ||= !turnFinished && standIn.state === 'running';
        } else {
          joinText = followsText;
          joinThought = followsThought;
        }
        continue;
      }
      if (!alreadyInLane(current, 'tool', tool.id)) {
        current.activity.push({ kind: 'tool', id: tool.id, tool });
      }
      if (block.thought && current.nextThoughts.length === 0 && block.thought !== publicThought) {
        // A surface splits display entries, not the response's repeated tool metadata.
        current.nextThoughts.push(block.thought);
        publicThought = block.thought;
        (current.nextThoughtSources ??= []).push({
          messageId: message.id,
          sessionId: message.session_id,
          partId: block.id,
          field: 'thought',
          callId: block.tool_id,
        });
      }
      current.streaming ||= !turnFinished && ['pending', 'running'].includes(tool.state);
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'task') {
      const task = tasks[block.task_id];
      // An unresolved task contributes nothing here; like an unresolved tool the
      // block stays residual so its typed unavailable state renders in place.
      if (!task) {
        flush();
        segments.push({ kind: 'block', block });
        continue;
      }
      if (!alreadyInLane(current, 'task', task.id)) {
        current.activity.push({ kind: 'task', id: task.id, task });
      }
      const turnFinished = Boolean(message.stop_reason || message.completed_at);
      current.streaming ||= !turnFinished && ['queued', 'running'].includes(task.state);
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'subagent' && block.stage) {
      // Delegated-agent lifecycle notices ("Delegated agent: active", "cancelled")
      // are harness status notices, not the agent's own tool calls.
      consumed.add(block.id);
      joinText = followsText;
      joinThought = followsThought;
      continue;
    }
    if (block.type === 'agent_message') {
      if (messageToolOwnsReceipt(current, block.message)) {
        consumed.add(block.id);
        continue;
      }
      if (!alreadyInLane(current, 'agent_message', block.id)) {
        current.activity.push({ kind: 'agent_message', id: block.id, block });
      }
      consumed.add(block.id);
      continue;
    }
    if (block.type === 'mcp_app') {
      if (!alreadyInLane(current, 'mcp_app', block.id)) {
        current.activity.push({ kind: 'mcp_app', id: block.id, block });
      }
      consumed.add(block.id);
      continue;
    }
    // A change reported after a call belongs to that call's run: it folds with
    // the run and shows when the run opens. One its call already shows is dropped.
    if (block.type === 'diff') {
      const lastSegment = segments.at(-1);
      const lane = current.activity.some((entry) => entry.kind === 'tool')
        ? current
        : !hasIterationContent(current) && lastSegment?.kind === 'iterations'
          ? lastSegment.iterations.at(-1)
          : undefined;
      if (lane?.activity.some((entry) => entry.kind === 'tool')) {
        const shown = lane.activity.some(
          (entry) => entry.kind === 'tool' && toolShowsDiff(entry.tool, block),
        );
        if (!shown && !alreadyInLane(lane, 'diff', block.id))
          lane.activity.push({ kind: 'diff', id: block.id, block });
        consumed.add(block.id);
        continue;
      }
    }
    flush(
      block.type === 'text' &&
        block.channel === 'answer' &&
        !current.activity.some((entry) => entry.kind === 'tool'),
    );
    const previous = segments.at(-1);
    // Text parts with nothing shown between them read as one passage, whatever
    // unshown part split them (a script's call, an empty thought, a transport note).
    if (
      block.type === 'text' &&
      previous?.kind === 'block' &&
      previous.block.type === 'text' &&
      (previous.block.channel ?? null) === (block.channel ?? null) &&
      (previous.block.agent_id ?? '') === (block.agent_id ?? '')
    ) {
      // A stream cut keeps its own spacing, a sentence left open continues, and
      // separate steps stay paragraphs (#67).
      previous.block = {
        ...previous.block,
        text:
          previous.block.text +
          textPartSeparator(previous.block.text, block.text, followsText) +
          block.text,
        streaming: block.streaming,
      };
    } else {
      segments.push({ kind: 'block', block });
    }
    joinText = block.type === 'text';
  }
  insertFeedback(previousPartId);
  flush(
    messageCompletedNormally(message) && !current.activity.some((entry) => entry.kind === 'tool'),
    // A reply whose own notice already says it stopped (an error part, or the service's
    // reason) gets no second Interrupted mark for the same event (#54).
    messageInterrupted(message) && !replyStatesItsEnd(message),
  );
  return { compactionRecords, consumed, iterations, segments };
}

function messageToolOwnsReceipt(iteration: ConversationIteration, message: string): boolean {
  return iteration.activity.some(
    (entry) =>
      entry.kind === 'tool' &&
      entry.tool.name === 'message_agent' &&
      asRecord(entry.tool.input)?.message === message &&
      entry.tool.presentation?.blocks.some((block) => block.result_kind === 'message'),
  );
}

/** `tool.input` is `unknown` on the wire; narrow it before reading a field. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The row of a script whose own call is not in the loaded transcript: named as a
 * script, its state and timing read from its calls, so its calls nest under it.
 */
function scriptStandIn(
  tools: Readonly<Record<string, ToolInvocation>>,
  parentId: string,
  first: ToolInvocation,
): ToolInvocation {
  const children = childToolInvocations(tools, parentId);
  const running = children.some((tool) => ['pending', 'running'].includes(tool.state));
  const ends = children.map((tool) => tool.completed_at ?? '').filter(Boolean);
  const note = t`This script's own row is in an earlier part of the conversation. Its calls are listed here.`;
  return {
    id: parentId,
    session_id: first.session_id,
    name: 'run_python',
    // A script's outcome is its own; its calls ending is all that is known here.
    state: running ? 'running' : 'succeeded',
    started_at: children[0]?.started_at ?? first.started_at,
    ...(running || !ends.length ? {} : { completed_at: ends.sort().at(-1) }),
    presentation: {
      summary: note,
      blocks: [{ id: 'script-stand-in', type: 'text', text: note }],
    },
  };
}

const laneKeysCache = new WeakMap<
  ConversationIteration,
  { syncedLength: number; keys: Set<string> }
>();

function alreadyInLane(
  iteration: ConversationIteration,
  kind: ConversationActivity['kind'],
  id: string,
): boolean {
  let entry = laneKeysCache.get(iteration);
  if (!entry) {
    entry = { syncedLength: 0, keys: new Set<string>() };
    laneKeysCache.set(iteration, entry);
  }
  const activity = iteration.activity;
  if (entry.syncedLength > activity.length) {
    entry.keys.clear();
    entry.syncedLength = 0;
  }
  while (entry.syncedLength < activity.length) {
    const item = activity[entry.syncedLength++];
    entry.keys.add(`${item.kind}\u0000${item.id}`);
  }
  return entry.keys.has(`${kind}\u0000${id}`);
}

function emptyIteration(message: Message, index: number): ConversationIteration {
  return {
    id: `${message.id}:iteration:${index}`,
    index,
    agentId: 'main',
    thinking: [],
    nextThoughts: [],
    activity: [],
    tools: [],
    tasks: [],
    terminal: false,
    interrupted: false,
    streaming: false,
    summary: '',
  };
}

function hasIterationContent(iteration: ConversationIteration): boolean {
  return (
    iteration.thinking.length > 0 ||
    iteration.nextThoughts.length > 0 ||
    iteration.activity.length > 0
  );
}

function messageCompletedNormally(message: Message): boolean {
  if (!message.completed_at && !message.stop_reason) return false;
  return !messageInterrupted(message);
}

function messageInterrupted(message: Message): boolean {
  return ['cancelled', 'error', 'failed', 'interrupted'].includes(
    message.stop_reason?.toLocaleLowerCase() ?? '',
  );
}

function reasoningLabel(_provider?: string): string {
  return t`Thinking`;
}

function iterationSummary(
  nextThoughts: readonly string[],
  tools: readonly ToolInvocation[],
  tasks: readonly Task[],
  terminal: boolean,
  eventSummary?: string,
  subagent?: Extract<MessageBlock, { type: 'subagent' }>,
): string {
  const thought = nextThoughts.find((value) => value.trim());
  if (thought) return compactSentence(thought);
  if (eventSummary) return compactSentence(eventSummary);
  const tool = tools[0];
  if (tool) {
    const name = tool.title ?? tool.name;
    return t`${name} requested`;
  }
  const task = tasks[0];
  if (task) return compactSentence(task.title);
  if (subagent) {
    return subagent.stage === 'delegate.started' ? t`Child agent started` : t`Child agent returned`;
  }
  return terminal ? t`Preparing the final response` : t`Reasoning about the next action`;
}

function compactSentence(value: string): string {
  // A one-line summary is plain text: inline markdown markers (a reasoning
  // summary's **heading**, `code`, # levels) are dropped, never shown raw.
  // Some providers emit consecutive summary headings without whitespace. Keep
  // their boundaries readable without rewriting the stored reasoning text.
  const plain = value
    .replace(/(\*\*|__)\s*\1/gu, '$1 $1')
    .replace(/(\*\*|__|`)/gu, '')
    .replace(/^\s*#{1,6}\s+/gmu, '');
  const line = plain.replace(/\s+/gu, ' ').trim();
  const sentenceEnd = line.search(/(?<=[.!?])\s/u);
  const sentence = (sentenceEnd >= 0 ? line.slice(0, sentenceEnd + 1) : line).trim();
  return truncate(sentence, SUMMARY_TRUNCATE_CHARS);
}
