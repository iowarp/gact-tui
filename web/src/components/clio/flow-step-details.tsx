import type { FlowCallTurn, FlowRunUsage, Message, ToolInvocation } from '@clio/core/v3';
import { ArrowUpRightIcon, ChevronRightIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@clio/view-kit/react/badge';
import { Button } from '@clio/view-kit/react/button';
import {
  useFlowTaskInput,
  useParentFlowRefresh,
  useTaskChildSession,
} from '@/hooks/use-flow-run';
import type { EarlierMessages } from '@/hooks/use-earlier-messages';
import { useLiveSessionTranscript } from '@/hooks/use-live-session-transcript';
import { rowDuration, type FlowInfo } from '@/hooks/use-flow-presentation';
import { callModel } from '@/lib/flow-run-usage';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { useLiveStore } from '@/store/live-store';
import { ContentMarkdown } from './content-markdown';
import {
  isHarnessContinuationMessage,
  isProjectionOnlyA2UIMessage,
} from './conversation-message-projection';
import { FlowName } from './flow-name';
import { FlowPayloadSection } from './flow-payload-section';
import type { FlowPick } from './flow-railroad';
import type { FlowQuestion } from './flow-run-edits';
import { StepQuestions } from './flow-run-edit-list';
import { Fact, FlowVerdictView } from './flow-run-parts';
import {
  flowCallStatus,
  flowStepSubtext,
  parseDelegatedInput,
  type FlowMember,
  type FlowState,
  type FlowStep,
} from './flow-run-presentation';
import { StepFolder } from './node-folder';
import { delegationPrompt, isParentDelegation } from './parent-delegation';
import { isQuestionWaitTool } from './question-tool-presentation';
import { ClioStatus } from '@clio/view-kit/react/status';
import { ClioToolInvocation } from './tool-invocation';
import { TranscriptReasoningPassage } from './transcript-reasoning-passage';
import { ph, plural, t } from '@lingui/core/macro';

const DEFAULT_RECENT_ACTIVITY_COUNT = 5;

type RecentActivityItem =
  | { kind: 'reasoning'; id: string; text: string; durationMs?: number }
  | { kind: 'tool'; id: string; tool: ToolInvocation }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'error'; id: string; text: string };

const TERMINAL_ANSWER_STOP_REASONS = new Set(['end_turn', 'stop', 'completed']);

const TRUNCATED_OR_FAILED_STOP_REASONS = new Set([
  'max_tokens',
  'length',
  'max_turn_requests',
  'error',
  'failed',
  'cancelled',
  'interrupted',
]);

function isIntermediateAssistantBlock(block: Message['blocks'][number]): boolean {
  return (
    block.type === 'tool' ||
    block.type === 'subagent' ||
    block.type === 'task' ||
    block.type === 'reasoning' ||
    block.type === 'error' ||
    (block.type === 'text' && block.channel === 'next_thought')
  );
}

function isAnswerTextBlock(
  block: Message['blocks'][number],
): block is Extract<Message['blocks'][number], { type: 'text' }> {
  return block.type === 'text' && (!block.channel || block.channel === 'answer');
}

function messageHasStreamingBlock(message: Message): boolean {
  return message.blocks.some((block) => 'streaming' in block && block.streaming === true);
}

function messageErrorDetail(message: Message): string | undefined {
  const info = message.error_info;
  if (info) {
    const msg = typeof info.message === 'string' ? info.message.trim() : '';
    if (msg) return msg;
    const err = typeof info.error === 'string' ? info.error.trim() : '';
    if (err) return err;
    const code = typeof info.code === 'string' ? info.code.trim() : '';
    if (code) return code.replaceAll('_', ' ');
  }
  for (let i = message.blocks.length - 1; i >= 0; i -= 1) {
    const block = message.blocks[i]!;
    if (block.type === 'error') {
      const detail = block.message.trim() || block.code.trim();
      if (detail) return detail;
    }
  }
  const stopReason = message.stop_reason?.trim().toLowerCase() ?? '';
  if (stopReason && TRUNCATED_OR_FAILED_STOP_REASONS.has(stopReason)) {
    return stopReason.replaceAll('_', ' ');
  }
  return undefined;
}

function messageHasErrorOrTruncation(message: Message): boolean {
  if (message.error_info != null) return true;
  if (message.blocks.some((block) => block.type === 'error')) return true;
  const stopReason = message.stop_reason?.trim().toLowerCase() ?? '';
  return Boolean(stopReason && TRUNCATED_OR_FAILED_STOP_REASONS.has(stopReason));
}

function messageCompletedWithFinalAnswer(message: Message): boolean {
  if (message.canvas || messageHasStreamingBlock(message) || messageHasErrorOrTruncation(message)) {
    return false;
  }
  const stopReason = message.stop_reason?.trim().toLowerCase() ?? '';
  if (stopReason) return TERMINAL_ANSWER_STOP_REASONS.has(stopReason);
  return Boolean(message.completed_at);
}

function extractCompletedFinalAnswer(
  message: Message | undefined,
):
  | { status: 'matched'; text: string; blockIds: ReadonlySet<string> }
  | { status: 'failed'; errorDetail?: string }
  | { status: 'intermediate' }
  | { status: 'missing' } {
  if (!message) return { status: 'missing' };

  if (messageHasErrorOrTruncation(message)) {
    return { status: 'failed', errorDetail: messageErrorDetail(message) };
  }

  const hasAnyContent = message.blocks.some(
    (block) =>
      (block.type === 'text' && Boolean(block.text.trim())) ||
      block.type === 'tool' ||
      block.type === 'reasoning' ||
      block.type === 'subagent' ||
      block.type === 'task' ||
      block.type === 'error',
  );

  if (!messageCompletedWithFinalAnswer(message)) {
    return hasAnyContent ? { status: 'intermediate' } : { status: 'missing' };
  }

  let lastActivityIndex = -1;
  for (let i = message.blocks.length - 1; i >= 0; i -= 1) {
    if (isIntermediateAssistantBlock(message.blocks[i]!)) {
      lastActivityIndex = i;
      break;
    }
  }

  const trailing = message.blocks.slice(lastActivityIndex + 1);
  const answerTexts: string[] = [];
  const blockIds = new Set<string>();
  for (const block of trailing) {
    if (!isAnswerTextBlock(block)) continue;
    const trimmed = block.text.trim();
    if (!trimmed) continue;
    answerTexts.push(trimmed);
    blockIds.add(block.id);
  }

  if (answerTexts.length > 0) {
    return { status: 'matched', text: answerTexts.join('\n\n'), blockIds };
  }
  return hasAnyContent ? { status: 'intermediate' } : { status: 'missing' };
}

/**
 * Extract chronological assistant transcript items for the Recent activity peek
 * (reasoning passages, tool calls, diagnostic errors, and assistant text).
 * Never promotes unlinked child transcript text into step/member `Output`.
 */
function extractRecentActivity(
  messages: readonly Message[],
  toolsById: Record<string, ToolInvocation>,
): RecentActivityItem[] {
  const allTools = Object.values(toolsById);
  const assistantMessages = messages.filter(
    (message) => message.role === 'assistant' && !isProjectionOnlyA2UIMessage(message),
  );

  const items: RecentActivityItem[] = [];
  for (const message of assistantMessages) {
    let sawErrorBlock = false;
    for (const block of message.blocks) {
      if (block.type === 'reasoning' && block.text.trim()) {
        items.push({
          kind: 'reasoning',
          id: `${message.id}:${block.id}`,
          text: block.text,
          durationMs: block.duration_ms,
        });
      } else if (block.type === 'tool') {
        const tool = toolsById[block.tool_id];
        if (!tool || isQuestionWaitTool(tool, allTools)) continue;
        items.push({ kind: 'tool', id: `${message.id}:${block.id}`, tool });
      } else if (block.type === 'error') {
        sawErrorBlock = true;
        const detail = block.message.trim() || block.code.trim();
        if (detail) {
          items.push({ kind: 'error', id: `${message.id}:${block.id}`, text: detail });
        }
      } else if (block.type === 'text' && block.text.trim()) {
        items.push({ kind: 'text', id: `${message.id}:${block.id}`, text: block.text.trim() });
      }
    }
    if (!sawErrorBlock && messageHasErrorOrTruncation(message)) {
      const detail = messageErrorDetail(message);
      if (detail) {
        items.push({ kind: 'error', id: `${message.id}:error-info`, text: detail });
      }
    }
  }

  return items;
}

function normalizeRunId(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractUserMessageText(message: Message): string {
  return message.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function isNonTurnUserMessage(message: Message): boolean {
  if (message.role !== 'user') return true;
  if (isHarnessContinuationMessage(message)) return true;
  const meta = message.metadata;
  if (
    meta?.steer_delivery ||
    meta?.plan_exit_resume === true ||
    meta?.ask_user_resume === true ||
    meta?.question_response_mode === 'async' ||
    meta?.mcp_app_response ||
    meta?.a2ui_action
  ) {
    return true;
  }
  return extractUserMessageText(message).startsWith('A2UI event: ');
}

interface RunMessageEvidence {
  prompt:
    | { status: 'matched'; text: string }
    | { status: 'ambiguous' }
    | { status: 'missing' };
  finalAnswer:
    | { status: 'matched'; text: string }
    | { status: 'ambiguous' }
    | { status: 'failed'; errorDetail?: string }
    | { status: 'intermediate' }
    | { status: 'missing' };
}

/**
 * Index visible transcript messages strictly by exact `message.run_id`.
 * Never guesses by position, count, timestamp, or prompt similarity.
 */
function indexVisibleRunEvidence(
  messages: readonly Message[],
): ReadonlyMap<string, RunMessageEvidence> {
  const grouped = new Map<string, Message[]>();
  for (const message of messages) {
    const runId = normalizeRunId(message.run_id);
    if (!runId) continue;
    const bucket = grouped.get(runId);
    if (bucket) bucket.push(message);
    else grouped.set(runId, [message]);
  }

  const byRunId = new Map<string, RunMessageEvidence>();
  for (const [runId, runMessages] of grouped) {
    const delegationTexts: string[] = [];
    const userPromptTexts: string[] = [];
    const assistantMessages: Message[] = [];

    for (const message of runMessages) {
      let hasDelegationBlock = false;
      for (const block of message.blocks) {
        if (isParentDelegation(block)) {
          hasDelegationBlock = true;
          delegationTexts.push(block.text.trim());
        }
      }
      if (message.role === 'user' && !hasDelegationBlock && !isNonTurnUserMessage(message)) {
        const text = extractUserMessageText(message);
        if (text) userPromptTexts.push(text);
      } else if (message.role === 'assistant' && !isProjectionOnlyA2UIMessage(message)) {
        assistantMessages.push(message);
      }
    }

    let prompt: RunMessageEvidence['prompt'];
    if (delegationTexts.length > 1) {
      prompt = { status: 'ambiguous' };
    } else if (delegationTexts.length === 1) {
      prompt = delegationTexts[0]
        ? { status: 'matched', text: delegationTexts[0] }
        : { status: 'missing' };
    } else if (userPromptTexts.length > 1) {
      prompt = { status: 'ambiguous' };
    } else if (userPromptTexts.length === 1) {
      prompt = { status: 'matched', text: userPromptTexts[0]! };
    } else {
      prompt = { status: 'missing' };
    }

    const lastAssistant = assistantMessages.at(-1);
    let finalAnswer: RunMessageEvidence['finalAnswer'];
    if (prompt.status === 'ambiguous') {
      finalAnswer = { status: 'ambiguous' };
    } else {
      const extracted = extractCompletedFinalAnswer(lastAssistant);
      if (extracted.status === 'matched') {
        finalAnswer = { status: 'matched', text: extracted.text };
      } else if (extracted.status === 'failed') {
        finalAnswer = { status: 'failed', errorDetail: extracted.errorDetail };
      } else if (extracted.status === 'intermediate') {
        finalAnswer = { status: 'intermediate' };
      } else {
        const hadEarlierAssistantActivity = assistantMessages.some((message) =>
          message.blocks.some(
            (block) =>
              (block.type === 'text' && Boolean(block.text.trim())) ||
              block.type === 'tool' ||
              block.type === 'reasoning' ||
              block.type === 'subagent' ||
              block.type === 'task' ||
              block.type === 'error',
          ),
        );
        finalAnswer = hadEarlierAssistantActivity
          ? { status: 'intermediate' }
          : { status: 'missing' };
      }
    }

    byRunId.set(runId, { prompt, finalAnswer });
  }

  return byRunId;
}

const PREVIEW_SAMPLE_CHARS = 240;
const PREVIEW_MAX_CHARS = 120;
const PREVIEW_OBJECT_KEYS = [
  'answer',
  'summary',
  'message',
  'rationale',
  'synthesis',
  'question',
  'task',
  'prompt',
  'verdict',
  'status',
  'reason',
  'error',
] as const;

/** Collapse a small bounded sample into one clean single-line preview. */
function formatInlinePreview(sample: string): string {
  const cleaned = sample
    .slice(0, PREVIEW_SAMPLE_CHARS)
    .replace(/^\[(?:CLIO|Agent session)[^\]]*\]\s*/u, '')
    .replace(/^Input:\s*```json\s*/u, '')
    .replace(/^[#>*`\-\s]+/gm, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > PREVIEW_MAX_CHARS
    ? `${cleaned.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`
    : cleaned;
}

/** Pick a bounded string preview from an entry field without serializing whole large objects. */
function samplePayloadValue(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, PREVIEW_SAMPLE_CHARS);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of PREVIEW_OBJECT_KEYS) {
      const candidate = record[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.slice(0, PREVIEW_SAMPLE_CHARS);
      }
    }
  }
  return '';
}

/**
 * Every nonempty turn history (including `[T1]`) renders through `StepTurnsSection`
 * so exact `run_id` / `output_run_id` identity applies instead of falling back
 * to the child session's latest answer. Ordinary no-turn steps keep their layout.
 */
function shouldShowTurnHistory(turns: readonly FlowCallTurn[] | undefined): boolean {
  return Boolean(turns && turns.length > 0);
}

type TurnLifecycle = 'running' | 'waiting' | 'completed' | 'terminal_no_output' | 'unknown';

/**
 * Classify a turn's raw lifecycle explicitly instead of inferring successful
 * settlement from visual status tone or unknown statuses.
 */
function classifyTurnLifecycle(status?: string, outcome?: string): TurnLifecycle {
  const raw = (status ?? '').trim().toLowerCase();
  const normalizedOutcome = (outcome ?? '').trim().toLowerCase();
  switch (raw) {
    case 'running':
    case 'dispatching':
    case 'accepted':
      return 'running';
    case 'pending':
    case 'queued':
    case 'awaiting_input':
      return 'waiting';
    case 'completed':
    case 'returned':
    case 'returned_after_stop':
    case 'rejected':
    case 'output_rejected':
      return normalizedOutcome === 'failed' ? 'terminal_no_output' : 'completed';
    case 'failed':
    case 'timed_out':
    case 'cancelled':
    case 'not_run':
    case 'not_accepted':
      return 'terminal_no_output';
    default:
      return 'unknown';
  }
}

type TranscriptRunEvidence =
  | {
      kind: 'ready';
      history: 'complete' | 'partial';
      partialReason?: 'tail' | 'stalled';
      partialError?: string;
      byRunId: ReadonlyMap<string, RunMessageEvidence>;
    }
  | { kind: 'gap'; error?: string }
  | { kind: 'loading' }
  | { kind: 'unavailable' };

function buildTranscriptRunEvidence(
  childSessionId: string | undefined,
  liveTranscript: ReturnType<typeof useLiveSessionTranscript>,
  visibleRuns: ReadonlyMap<string, RunMessageEvidence>,
): TranscriptRunEvidence {
  if (!childSessionId) return { kind: 'unavailable' };
  const { history } = liveTranscript;
  if (history.status === 'loading') return { kind: 'loading' };
  if (history.status === 'unavailable') return { kind: 'unavailable' };
  if (history.status === 'partial') {
    if (history.reason === 'gap') {
      return { kind: 'gap', error: history.error };
    }
    return {
      kind: 'ready',
      history: 'partial',
      partialReason: history.reason,
      partialError: history.error,
      byRunId: visibleRuns,
    };
  }
  return { kind: 'ready', history: 'complete', byRunId: visibleRuns };
}

type TurnRunLink =
  | { kind: 'missing_run_id' }
  | { kind: 'shared_run_id'; runId: string }
  | { kind: 'loading'; runId: string }
  | { kind: 'unavailable'; runId: string }
  | { kind: 'gap'; runId: string; error?: string }
  | { kind: 'not_loaded'; runId: string; partialReason: 'tail' | 'stalled'; error?: string }
  | { kind: 'not_found'; runId: string }
  | {
      kind: 'matched';
      runId: string;
      run: RunMessageEvidence;
      partialReason?: 'tail' | 'stalled';
      partialError?: string;
    };

function resolveRunIdLink(
  rawRunId: string | null | undefined,
  sharedRunIds: ReadonlySet<string>,
  evidence: TranscriptRunEvidence,
): TurnRunLink {
  const runId = normalizeRunId(rawRunId);
  if (!runId) return { kind: 'missing_run_id' };
  if (sharedRunIds.has(runId)) return { kind: 'shared_run_id', runId };
  if (evidence.kind === 'loading') return { kind: 'loading', runId };
  if (evidence.kind === 'unavailable') return { kind: 'unavailable', runId };
  if (evidence.kind === 'gap') return { kind: 'gap', runId, error: evidence.error };

  const run = evidence.byRunId.get(runId);
  if (!run) {
    if (evidence.history === 'partial') {
      return {
        kind: 'not_loaded',
        runId,
        partialReason: evidence.partialReason ?? 'tail',
        error: evidence.partialError,
      };
    }
    return { kind: 'not_found', runId };
  }

  return {
    kind: 'matched',
    runId,
    run,
    ...(evidence.history === 'partial'
      ? { partialReason: evidence.partialReason ?? 'tail', partialError: evidence.partialError }
      : {}),
  };
}

function hasExplicitPayload(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function normalizeTopLevelPayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

const MAX_PAYLOAD_COMPARE_DEPTH = 12;

function deepValuesEqual(left: unknown, right: unknown, depth: number): boolean {
  if (depth > MAX_PAYLOAD_COMPARE_DEPTH) return false;
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => deepValuesEqual(item, right[index], depth + 1));
  }
  const leftRec = left as Record<string, unknown>;
  const rightRec = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRec).filter((key) => leftRec[key] !== undefined);
  const rightKeys = Object.keys(rightRec).filter((key) => rightRec[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(rightRec, key) &&
      deepValuesEqual(leftRec[key], rightRec[key], depth + 1),
  );
}

function payloadsEqual(a: unknown, b: unknown): boolean {
  return deepValuesEqual(normalizeTopLevelPayload(a), normalizeTopLevelPayload(b), 0);
}

function hasExplicitTurnInput(entry: FlowCallTurn): boolean {
  return hasExplicitPayload(entry.input);
}

function explicitTurnOutputText(entry: FlowCallTurn): string | undefined {
  if (typeof entry.output === 'string' && entry.output.trim()) return entry.output.trim();
  return entry.answer?.trim() || undefined;
}

function hasExplicitTurnOutput(entry: FlowCallTurn): boolean {
  return hasExplicitPayload(entry.output) || Boolean(explicitTurnOutputText(entry));
}

function resolveTurnDisplayedOutput(
  entry: FlowCallTurn,
  lifecycle: TurnLifecycle,
  outputLink: TurnRunLink,
): { raw?: unknown; text?: string } {
  const directOutputText = explicitTurnOutputText(entry);
  const hasDirectOutputRaw = hasExplicitPayload(entry.output);
  const hasDirectOutput = hasDirectOutputRaw || Boolean(directOutputText);
  const matchedOutputText =
    !hasDirectOutput &&
    lifecycle === 'completed' &&
    outputLink.kind === 'matched' &&
    outputLink.run.finalAnswer.status === 'matched'
      ? outputLink.run.finalAnswer.text
      : undefined;
  const text = hasDirectOutput ? directOutputText : matchedOutputText;
  const raw = hasDirectOutputRaw ? entry.output : text;
  return { raw, text };
}

function turnInputEmptyMessage(
  turnNumber: number,
  lifecycle: TurnLifecycle,
  link: TurnRunLink,
  isFetchingFirstInput: boolean,
): string {
  if (link.kind === 'loading' || (turnNumber === 1 && isFetchingFirstInput)) {
    return t`Loading the input…`;
  }
  switch (link.kind) {
    case 'missing_run_id':
      return lifecycle === 'running' || lifecycle === 'waiting'
        ? t`No input was recorded on this turn, and it does not have a confirmed run link yet. Open the transcript to inspect it directly.`
        : t`This turn has no input run link, so its input cannot be matched from the transcript. Open the transcript to inspect it directly.`;
    case 'shared_run_id':
      return t`Multiple turns share this run link, so Turn ${ph({ number: turnNumber })} cannot be matched unambiguously from the transcript. Open the transcript to inspect it directly.`;
    case 'gap':
      return t`Live transcript updates had a gap, so Turn ${ph({ number: turnNumber })} cannot be verified from the transcript. Reload or open the transcript.`;
    case 'unavailable':
      return t`This turn entry has no recorded input and no child transcript is available.`;
    case 'not_loaded':
      return link.partialReason === 'stalled'
        ? t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })} is not in the loaded history. Reload or open the transcript.`
        : t`Turn ${ph({ number: turnNumber })} is not in the currently loaded transcript page. Load earlier messages or open the transcript.`;
    case 'not_found':
      return t`No transcript messages match Turn ${ph({ number: turnNumber })}'s run link, and no direct input was recorded on this turn.`;
    case 'matched':
      if (link.run.prompt.status === 'ambiguous') {
        return t`Multiple prompts share Turn ${ph({ number: turnNumber })}'s run link, so its input cannot be matched unambiguously. Open the transcript to inspect it directly.`;
      }
      if (link.partialReason === 'stalled') {
        return t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })}'s input may be in unloaded history. Reload or open the transcript.`;
      }
      if (link.partialReason === 'tail') {
        return t`Turn ${ph({ number: turnNumber })}'s input is not in the currently loaded transcript page. Load earlier messages or open the transcript.`;
      }
      return t`No prompt was recorded in the transcript for Turn ${ph({ number: turnNumber })}'s run link.`;
  }
}

function turnOutputEmptyMessage(
  name: string,
  turnNumber: number,
  entryStatus: string,
  lifecycle: TurnLifecycle,
  link: TurnRunLink,
): string {
  if (lifecycle === 'waiting') {
    return entryStatus.trim().toLowerCase() === 'awaiting_input'
      ? t`Waiting for input before ${ph({ name })} can finish Turn ${ph({ number: turnNumber })}.`
      : t`Waiting to start Turn ${ph({ number: turnNumber })}.`;
  }
  if (lifecycle === 'running') {
    return t`Hasn't returned yet. ${ph({ name })} is still working.`;
  }
  if (lifecycle === 'terminal_no_output') {
    return t`Turn ${ph({ number: turnNumber })} did not produce a completed output. Open the transcript to inspect any partial activity or errors.`;
  }
  if (lifecycle === 'unknown') {
    return t`Turn ${ph({ number: turnNumber })}'s state is not confirmed, so no output is inferred from the transcript. Open the transcript to inspect it directly.`;
  }
  if (link.kind === 'loading') {
    return t`Loading the output…`;
  }
  switch (link.kind) {
    case 'missing_run_id':
      return t`This turn has no output run link, so its output cannot be matched from the transcript. Open the transcript to inspect it directly.`;
    case 'shared_run_id':
      return t`Multiple turns share this run link, so Turn ${ph({ number: turnNumber })} cannot be matched unambiguously from the transcript. Open the transcript to inspect it directly.`;
    case 'gap':
      return t`Live transcript updates had a gap, so Turn ${ph({ number: turnNumber })} cannot be verified from the transcript. Reload or open the transcript.`;
    case 'unavailable':
      return t`This turn entry has no recorded output and no child transcript is available.`;
    case 'not_loaded':
      return link.partialReason === 'stalled'
        ? t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })} is not in the loaded history. Reload or open the transcript.`
        : t`Turn ${ph({ number: turnNumber })} is not in the currently loaded transcript page. Load earlier messages or open the transcript.`;
    case 'not_found':
      return t`No transcript messages match Turn ${ph({ number: turnNumber })}'s output run link, and no direct output was recorded on this turn.`;
    case 'matched':
      if (link.run.finalAnswer.status === 'ambiguous') {
        return t`Multiple prompts share Turn ${ph({ number: turnNumber })}'s output run link, so its output cannot be matched unambiguously. Open the transcript to inspect it directly.`;
      }
      if (link.run.finalAnswer.status === 'failed') {
        return link.run.finalAnswer.errorDetail
          ? t`Turn ${ph({ number: turnNumber })}'s reply did not finish cleanly (${ph({ detail: link.run.finalAnswer.errorDetail })}), so it is not shown as final output. Open the transcript to inspect it directly.`
          : t`Turn ${ph({ number: turnNumber })}'s reply was interrupted or truncated, so it is not shown as final output. Open the transcript to inspect it directly.`;
      }
      if (link.run.finalAnswer.status === 'intermediate') {
        return t`Only intermediate activity was found for Turn ${ph({ number: turnNumber })}'s output run link, with no completed final output. Open the transcript to inspect it directly.`;
      }
      if (link.partialReason === 'stalled') {
        return t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })}'s output could not be verified. Reload or open the transcript.`;
      }
      if (link.partialReason === 'tail') {
        return t`No completed output for Turn ${ph({ number: turnNumber })}'s output run link is in the currently loaded transcript page. Load earlier messages or open the transcript.`;
      }
      return t`No completed output was recorded in the transcript for Turn ${ph({ number: turnNumber })}'s output run link.`;
  }
}

const PREVIEW_DELEGATION_PARSE_LIMIT = 4096;

/** Compute a cheap single-line preview for one collapsed turn row without parsing full text. */
function turnRowPreview(
  entry: FlowCallTurn,
  inputLink: TurnRunLink,
  outputLink: TurnRunLink,
  lifecycle: TurnLifecycle,
  provenFirstInput?: { raw?: unknown; text?: string },
): string {
  const directOutput = samplePayloadValue(entry.answer) || samplePayloadValue(entry.output);
  if (directOutput) return formatInlinePreview(directOutput);

  if (
    lifecycle === 'completed' &&
    outputLink.kind === 'matched' &&
    outputLink.run.finalAnswer.status === 'matched'
  ) {
    return formatInlinePreview(outputLink.run.finalAnswer.text.slice(0, PREVIEW_SAMPLE_CHARS));
  }

  const directInput = samplePayloadValue(entry.input);
  if (directInput) return formatInlinePreview(directInput);

  if (provenFirstInput?.text) {
    return formatInlinePreview(provenFirstInput.text.slice(0, PREVIEW_SAMPLE_CHARS));
  }
  if (provenFirstInput?.raw !== undefined) {
    const sampled = samplePayloadValue(provenFirstInput.raw);
    if (sampled) return formatInlinePreview(sampled);
  }

  if (inputLink.kind === 'matched' && inputLink.run.prompt.status === 'matched') {
    const promptText = inputLink.run.prompt.text;
    const sample =
      promptText.length <= PREVIEW_DELEGATION_PARSE_LIMIT
        ? delegationPrompt(promptText)
        : promptText.slice(0, PREVIEW_SAMPLE_CHARS);
    if (sample.trim()) return formatInlinePreview(sample.slice(0, PREVIEW_SAMPLE_CHARS));
  }
  return '';
}

function turnDurationMs(startedAt?: string, completedAt?: string): number | undefined {
  if (!startedAt || !completedAt) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return undefined;
  return end - start;
}

interface StepTurnRow {
  entry: FlowCallTurn;
  status: FlowState;
  lifecycle: TurnLifecycle;
  inputLink: TurnRunLink;
  outputLink: TurnRunLink;
  provenFirst?: { raw?: unknown; text?: string };
  needsInput: boolean;
  needsOutput: boolean;
  resolvedOutput: { raw?: unknown; text?: string };
}

function buildStepTurnRows(
  turns: readonly FlowCallTurn[],
  transcriptEvidence: TranscriptRunEvidence,
  fallbackFirstInput: { raw?: unknown; text?: string },
): StepTurnRow[] {
  const ordered = [...turns].sort((a, b) => a.turn - b.turn);
  const turn1Count = ordered.filter((entry) => entry.turn === 1).length;
  const hasProvenFirstInput =
    turn1Count === 1 &&
    (hasExplicitPayload(fallbackFirstInput.raw) || Boolean(fallbackFirstInput.text?.trim()));

  const runIdCounts = new Map<string, number>();
  for (const entry of ordered) {
    const entryIds = new Set<string>();
    const inputId = normalizeRunId(entry.run_id);
    const outputId = normalizeRunId(entry.output_run_id);
    if (inputId) entryIds.add(inputId);
    if (outputId) entryIds.add(outputId);
    for (const id of entryIds) {
      runIdCounts.set(id, (runIdCounts.get(id) ?? 0) + 1);
    }
  }
  const sharedRunIds = new Set<string>();
  for (const [runId, count] of runIdCounts) {
    if (count > 1) sharedRunIds.add(runId);
  }

  return ordered.map((entry) => {
    const status = flowCallStatus(entry.status, entry.outcome);
    const lifecycle = classifyTurnLifecycle(entry.status, entry.outcome);
    const inputLink = resolveRunIdLink(entry.run_id, sharedRunIds, transcriptEvidence);
    const outputLink = resolveRunIdLink(entry.output_run_id, sharedRunIds, transcriptEvidence);
    const provenFirst =
      entry.turn === 1 && hasProvenFirstInput ? fallbackFirstInput : undefined;
    const needsInput = !hasExplicitTurnInput(entry) && provenFirst === undefined;
    const needsOutput = lifecycle === 'completed' && !hasExplicitTurnOutput(entry);
    const resolvedOutput = resolveTurnDisplayedOutput(entry, lifecycle, outputLink);
    return {
      entry,
      status,
      lifecycle,
      inputLink,
      outputLink,
      provenFirst,
      needsInput,
      needsOutput,
      resolvedOutput,
    };
  });
}

function latestTurnDisplaysOutput(
  turnRows: readonly StepTurnRow[],
  directOutputRaw: unknown,
): boolean {
  if (!hasExplicitPayload(directOutputRaw)) return false;
  const latest = turnRows.at(-1);
  if (!latest) return false;
  const displayed = hasExplicitPayload(latest.resolvedOutput.raw)
    ? latest.resolvedOutput.raw
    : latest.resolvedOutput.text;
  if (!hasExplicitPayload(displayed)) return false;
  return payloadsEqual(directOutputRaw, displayed);
}

function turnRowsDisplayInput(
  turnRows: readonly StepTurnRow[],
  directInput: unknown,
): boolean {
  if (!hasExplicitPayload(directInput)) return false;
  for (const row of turnRows) {
    if (hasExplicitTurnInput(row.entry)) {
      if (payloadsEqual(directInput, row.entry.input)) return true;
      continue;
    }
    if (row.provenFirst !== undefined) {
      const proven = hasExplicitPayload(row.provenFirst.raw)
        ? row.provenFirst.raw
        : row.provenFirst.text;
      if (hasExplicitPayload(proven) && payloadsEqual(directInput, proven)) return true;
      continue;
    }
    if (row.inputLink.kind === 'matched' && row.inputLink.run.prompt.status === 'matched') {
      const parsed = parseDelegatedInput(row.inputLink.run.prompt.text);
      const matched = hasExplicitPayload(parsed.raw) ? parsed.raw : parsed.text;
      if (hasExplicitPayload(matched) && payloadsEqual(directInput, matched)) return true;
    }
  }
  return false;
}

/** Lazily mounted body for a single expanded turn: only parses & renders while open. */
function StepTurnBody({
  name,
  entry,
  inputLink,
  outputLink,
  lifecycle,
  provenFirstInput,
  resolvedOutput,
  isFetchingInput,
}: {
  name: string;
  entry: FlowCallTurn;
  inputLink: TurnRunLink;
  outputLink: TurnRunLink;
  lifecycle: TurnLifecycle;
  provenFirstInput?: { raw?: unknown; text?: string };
  resolvedOutput: { raw?: unknown; text?: string };
  isFetchingInput: boolean;
}) {
  const inputParsed = useMemo(() => {
    const hasDirectInput = hasExplicitTurnInput(entry);
    const hasProvenFirst =
      provenFirstInput !== undefined &&
      (hasExplicitPayload(provenFirstInput.raw) || Boolean(provenFirstInput.text?.trim()));
    const matchedPrompt =
      inputLink.kind === 'matched' && inputLink.run.prompt.status === 'matched'
        ? inputLink.run.prompt.text
        : undefined;
    return hasDirectInput
      ? { raw: entry.input, text: undefined }
      : hasProvenFirst
        ? provenFirstInput
        : matchedPrompt
          ? parseDelegatedInput(matchedPrompt)
          : { raw: undefined, text: undefined };
  }, [entry, inputLink, provenFirstInput]);

  const turnNumber = entry.turn;

  return (
    <div className="grid min-w-0 gap-3 pb-3 pl-5 pt-1" data-slot="flow-step-turn-body">
      <FlowPayloadSection
        dialogTitle={t`${ph({ name })}, Turn ${ph({ number: turnNumber })}: Input`}
        emptyMessage={turnInputEmptyMessage(turnNumber, lifecycle, inputLink, isFetchingInput)}
        label={t`Input`}
        previewLines={3}
        raw={inputParsed.raw}
        text={inputParsed.text}
      />

      <FlowPayloadSection
        dialogTitle={t`${ph({ name })}, Turn ${ph({ number: turnNumber })}: Output`}
        emptyMessage={turnOutputEmptyMessage(
          name,
          turnNumber,
          entry.status,
          lifecycle,
          outputLink,
        )}
        label={t`Output`}
        previewLines={4}
        raw={resolvedOutput.raw}
        text={resolvedOutput.text}
      />
    </div>
  );
}

const SCROLLABLE_TURNS_THRESHOLD = 8;

function StepTurnsSection({
  stepKey,
  name,
  turnRows,
  transcriptEvidence,
  earlier,
  onReload,
  isReloading,
  flowRefreshFailed,
  flowRefreshError,
  isFetchingInput,
  onOpenTranscript,
}: {
  stepKey: string;
  name: string;
  turnRows: readonly StepTurnRow[];
  transcriptEvidence: TranscriptRunEvidence;
  earlier?: EarlierMessages;
  onReload?: () => void;
  isReloading?: boolean;
  flowRefreshFailed?: boolean;
  flowRefreshError?: string;
  isFetchingInput: boolean;
  onOpenTranscript?: () => void;
}) {
  const latestTurn = turnRows.at(-1)?.entry.turn;
  const [openState, setOpenState] = useState<{ stepKey: string; turns: Set<number> }>(() => ({
    stepKey,
    turns: latestTurn !== undefined ? new Set([latestTurn]) : new Set(),
  }));

  // Reset open set whenever the user inspects a different step so only its latest turn is open.
  const openTurns = useMemo(() => {
    if (openState.stepKey === stepKey) return openState.turns;
    return latestTurn !== undefined ? new Set([latestTurn]) : new Set<number>();
  }, [latestTurn, openState, stepKey]);

  const listRef = useRef<HTMLDivElement>(null);
  const scrollable = turnRows.length > SCROLLABLE_TURNS_THRESHOLD;
  const userInteractedRef = useRef(false);
  const hasTranscript = transcriptEvidence.kind === 'ready' && transcriptEvidence.byRunId.size > 0;

  const recovery = useMemo(() => {
    let needsEarlierTail = false;
    let needsReloadStalled = false;
    let needsReloadGap = false;
    let hasSharedRunId = false;
    let hasMissingRunId = false;
    let hasAmbiguousPrompt = false;
    let partialError: string | undefined;

    const inspectLink = (link: TurnRunLink, kind: 'input' | 'output') => {
      if (link.kind === 'gap') {
        needsReloadGap = true;
        if (!partialError && link.error) partialError = link.error;
      } else if (link.kind === 'not_loaded') {
        if (link.partialReason === 'stalled') needsReloadStalled = true;
        else needsEarlierTail = true;
        if (!partialError && link.error) partialError = link.error;
      } else if (link.kind === 'matched') {
        const ambiguous =
          kind === 'input'
            ? link.run.prompt.status === 'ambiguous'
            : link.run.finalAnswer.status === 'ambiguous';
        const missing =
          kind === 'input'
            ? link.run.prompt.status === 'missing'
            : link.run.finalAnswer.status === 'missing';
        if (ambiguous) hasAmbiguousPrompt = true;
        if (missing && link.partialReason) {
          if (link.partialReason === 'stalled') needsReloadStalled = true;
          else needsEarlierTail = true;
          if (!partialError && link.partialError) partialError = link.partialError;
        }
      } else if (link.kind === 'shared_run_id') {
        hasSharedRunId = true;
      } else if (link.kind === 'missing_run_id') {
        hasMissingRunId = true;
      }
    };

    let needsTranscript = false;
    for (const row of turnRows) {
      if (row.needsInput) {
        needsTranscript = true;
        inspectLink(row.inputLink, 'input');
      }
      if (row.needsOutput) {
        needsTranscript = true;
        inspectLink(row.outputLink, 'output');
      }
    }

    // Inspect transcript health directly so turns currently missing a run_id
    // (for example before a parent flow refresh after child rewind recovery)
    // do not preempt Reload.
    if (needsTranscript) {
      if (transcriptEvidence.kind === 'gap') {
        needsReloadGap = true;
        if (!partialError && transcriptEvidence.error) partialError = transcriptEvidence.error;
      } else if (
        transcriptEvidence.kind === 'ready' &&
        transcriptEvidence.partialReason === 'stalled'
      ) {
        needsReloadStalled = true;
        if (!partialError && transcriptEvidence.partialError) {
          partialError = transcriptEvidence.partialError;
        }
      }
    }

    let note: string | undefined;
    if (flowRefreshFailed) {
      note = flowRefreshError
        ? t`Could not refresh flow details: ${ph({ error: flowRefreshError })}`
        : t`Could not refresh flow details. Reload to try again.`;
    } else if (needsReloadGap) {
      note = partialError
        ? partialError
        : t`Live transcript updates had a gap, so turns cannot be verified from the transcript. Reload or open the transcript.`;
    } else if (needsReloadStalled) {
      note = partialError
        ? t`Could not load earlier transcript messages: ${ph({ error: partialError })}`
        : t`Earlier transcript messages could not be loaded completely. Reload or open the transcript to inspect earlier turns.`;
    } else if (needsEarlierTail) {
      note = partialError
        ? t`Could not load earlier transcript messages: ${ph({ error: partialError })}`
        : t`Only the latest page of the child transcript is loaded. Load earlier messages or open the transcript to inspect earlier turns.`;
    } else if (hasSharedRunId) {
      note = t`Some turns share the same run link and cannot be matched unambiguously from the transcript. Open the transcript to inspect them directly.`;
    } else if (hasAmbiguousPrompt) {
      note = t`Some turns have multiple prompts under the same run link and cannot be matched unambiguously. Open the transcript to inspect them directly.`;
    } else if (hasMissingRunId) {
      note = t`Some turns are missing a run link, so their transcript prompts or outputs are not inferred automatically. Open the transcript to inspect them directly.`;
    }

    return {
      canLoadEarlier: needsEarlierTail && Boolean(earlier?.hasEarlier),
      canReload:
        (needsReloadGap || needsReloadStalled || Boolean(flowRefreshFailed) || hasMissingRunId) &&
        Boolean(onReload),
      note,
    };
  }, [
    earlier?.hasEarlier,
    flowRefreshError,
    flowRefreshFailed,
    onReload,
    transcriptEvidence,
    turnRows,
  ]);

  // For long multi-turn calls, start scrolled to the latest (open) turn without flooding the page.
  // Re-align once the child transcript finishes loading so Turn N's Output is visible too.
  useEffect(() => {
    userInteractedRef.current = false;
  }, [stepKey]);

  useEffect(() => {
    if (!scrollable || !listRef.current || userInteractedRef.current) return;
    const el = listRef.current;
    el.scrollTop = el.scrollHeight;
  }, [hasTranscript, scrollable, stepKey]);

  const toggleTurn = (turnNumber: number) => {
    userInteractedRef.current = true;
    setOpenState((prev) => {
      const base =
        prev.stepKey === stepKey
          ? new Set(prev.turns)
          : latestTurn !== undefined
            ? new Set([latestTurn])
            : new Set<number>();
      if (base.has(turnNumber)) base.delete(turnNumber);
      else base.add(turnNumber);
      return { stepKey, turns: base };
    });
  };

  return (
    <div className="grid min-w-0 gap-1.5" data-slot="flow-step-turns">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {plural(turnRows.length, { one: '# turn', other: '# turns' })}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {recovery.canLoadEarlier && earlier ? (
            <Button
              className="h-auto cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
              disabled={earlier.loading}
              onClick={earlier.load}
              size="xs"
              type="button"
              variant="link"
            >
              {earlier.loading
                ? t`Loading earlier messages…`
                : earlier.error
                  ? t`Retry`
                  : t`Load earlier messages`}
            </Button>
          ) : null}
          {recovery.canReload && onReload ? (
            <Button
              className="h-auto cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
              disabled={isReloading}
              onClick={onReload}
              size="xs"
              type="button"
              variant="link"
            >
              {isReloading ? t`Reloading…` : t`Reload`}
            </Button>
          ) : null}
          {onOpenTranscript ? (
            <Button
              className="h-auto cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
              onClick={onOpenTranscript}
              size="xs"
              type="button"
              variant="link"
            >
              {t`Open transcript`}
              <ArrowUpRightIcon aria-hidden="true" className="size-3" />
            </Button>
          ) : null}
        </div>
      </div>

      {recovery.note ? (
        <p
          className="text-xs leading-relaxed text-muted-foreground"
          data-slot="flow-step-turns-partial-note"
        >
          {recovery.note}
        </p>
      ) : null}

      <div
        className={cn(
          'min-w-0 divide-y divide-border/60 border-y border-border/60',
          scrollable && 'max-h-[26rem] overflow-y-auto pr-1',
        )}
        onPointerDown={() => {
          userInteractedRef.current = true;
        }}
        onWheel={() => {
          userInteractedRef.current = true;
        }}
        ref={listRef}
      >
        {turnRows.map(
          (
            { entry, status, lifecycle, inputLink, outputLink, provenFirst, resolvedOutput },
            index,
          ) => {
            const turnNumber = entry.turn;
            const isOpen = openTurns.has(turnNumber);
            const duration = rowDuration(turnDurationMs(entry.started_at, entry.completed_at));
            const preview = isOpen
              ? ''
              : turnRowPreview(entry, inputLink, outputLink, lifecycle, provenFirst);

            return (
              <div
                className="min-w-0"
                data-open={isOpen ? 'true' : 'false'}
                data-slot="flow-step-turn"
                key={`${entry.invocation || entry.handle || entry.run_id || entry.output_run_id || 'turn'}:${turnNumber}:${index}`}
              >
                <button
                  aria-expanded={isOpen}
                  className="flex w-full min-w-0 cursor-pointer items-center gap-2 py-1.5 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  onClick={() => toggleTurn(turnNumber)}
                  type="button"
                >
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 shrink-0 text-muted-foreground transition-transform',
                      isOpen && 'rotate-90',
                    )}
                  />
                  <span className="shrink-0 text-xs font-medium text-foreground">
                    {t`Turn ${ph({ number: turnNumber })}`}
                  </span>
                  <ClioStatus
                    className="shrink-0 px-1.5 py-0 text-caption"
                    label={status.label}
                    value={status.value}
                  />
                  {duration ? (
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                      {duration}
                    </span>
                  ) : null}
                  {!isOpen && preview ? (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {preview}
                    </span>
                  ) : null}
                </button>

                {isOpen ? (
                  <StepTurnBody
                    entry={entry}
                    inputLink={inputLink}
                    isFetchingInput={isFetchingInput}
                    lifecycle={lifecycle}
                    name={name}
                    outputLink={outputLink}
                    provenFirstInput={provenFirst}
                    resolvedOutput={resolvedOutput}
                  />
                ) : null}
              </div>
            );
          },
        )}
      </div>
    </div>
  );
}

/**
 * Generic inline step inspection band rendered inside `<FlowDetailBand>` when
 * any node on the Flow map or Timeline is selected (matching `step-2b-agent-inline.png`).
 *
 * Works uniformly for every flow (`deep-research`, `council`, `arena`, `workflow`,
 * `optimize-scan`, `run-a-study`).
 */
export function FlowStepInlineBand({
  pick,
  elapsed,
  flowHandle,
  flows,
  usage,
  questions = [],
  sessionId,
  onOpenHandle,
  onClose,
}: {
  pick: FlowPick;
  sessionId?: string;
  flowHandle?: string;
  questions?: readonly FlowQuestion[];
  elapsed: ReadonlyMap<string, number>;
  usage?: FlowRunUsage;
  flows?: ReadonlyMap<string, FlowInfo>;
  onOpenHandle: (handle: string) => void;
  onClose: () => void;
}) {
  if (pick.kind === 'closing') {
    return (
      <StepBandFrame name={pick.label} onClose={onClose} status={pick.state}>
        {pick.state.tone === 'done' ? (
          <FlowVerdictView flow={pick.flow} verdict={pick.verdict} />
        ) : (
          <p className="text-xs leading-5 text-muted-foreground">
            {pick.state.tone === 'cancelled'
              ? t`It did not run.`
              : pick.flow === 'arena'
                ? t`It runs once every entry has answered.`
                : t`It runs once every member has answered.`}
          </p>
        )}
      </StepBandFrame>
    );
  }

  if (pick.kind === 'member') {
    return (
      <MemberStepBand
        elapsed={elapsed.get(pick.member.key)}
        flowHandle={flowHandle}
        flows={flows}
        member={pick.member}
        model={callModel(usage, pick.member.handle)}
        onClose={onClose}
        onOpenHandle={onOpenHandle}
        sessionId={sessionId}
      />
    );
  }

  return (
    <WorkflowStepBand
      elapsed={elapsed.get(pick.step.id)}
      flowHandle={flowHandle}
      flows={flows}
      model={callModel(usage, pick.step.handle)}
      onClose={onClose}
      onOpenHandle={onOpenHandle}
      questions={questions}
      sessionId={sessionId}
      step={pick.step}
    />
  );
}

export const FlowPickDetails = FlowStepInlineBand;

function StepBandFrame({
  name,
  status,
  muted,
  subtext,
  badge,
  handle,
  time,
  onOpenHandle,
  onClose,
  children,
}: {
  name: string;
  status: FlowState;
  muted?: boolean;
  subtext?: string;
  badge?: string;
  handle?: string;
  time?: string;
  onOpenHandle?: (handle: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={`${name}: ${status.label}`}
      className="grid min-w-0 gap-3 text-xs leading-5"
      data-slot="flow-step-inline-band"
    >
      <div className="grid min-w-0 gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <span
            className={
              muted
                ? 'min-w-0 truncate text-sm font-semibold text-muted-foreground'
                : 'min-w-0 truncate text-sm font-semibold text-foreground'
            }
          >
            {name}
          </span>
          {muted ? (
            <Badge
              className="shrink-0 border-border/80 bg-muted/60 px-1.5 py-0 text-caption font-medium text-muted-foreground"
              variant="outline"
            >
              {status.label}
            </Badge>
          ) : (
            <ClioStatus
              className="shrink-0 px-1.5 py-0 text-caption"
              label={status.label}
              value={status.value}
            />
          )}
          {badge ? (
            <Badge className="shrink-0 px-1.5 py-0 text-[11px]" variant="outline">
              {badge}
            </Badge>
          ) : null}
          {time ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{time}</span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {handle && onOpenHandle ? (
              <Button
                aria-label={t`Open ${name} transcript`}
                className="h-7 cursor-pointer gap-1 px-2 text-xs font-medium"
                onClick={() => onOpenHandle(handle)}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Open transcript`}
                <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
            <Button
              aria-label={t`Close ${name}`}
              className="size-7 cursor-pointer"
              onClick={onClose}
              size="icon"
              type="button"
              variant="ghost"
            >
              <CloseIcon aria-hidden="true" className="size-3.5" />
            </Button>
          </span>
        </div>
        {subtext ? (
          <p className="m-0 text-xs text-muted-foreground" data-slot="flow-step-subtext">
            {subtext}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function StepRecentActivity({
  items,
  childSessionId,
  isPending,
  onOpenTranscript,
}: {
  items: readonly RecentActivityItem[];
  childSessionId?: string;
  isPending: boolean;
  onOpenTranscript?: () => void;
}) {
  const [showAll, setShowAll] = useState(false);

  if (isPending && items.length === 0) {
    return (
      <div className="grid min-w-0 gap-1.5" data-slot="flow-step-recent-activity">
        <span className="text-xs font-medium text-muted-foreground">{t`Recent activity`}</span>
        <p className="text-xs text-muted-foreground" role="status">
          {t`Loading recent activity…`}
        </p>
      </div>
    );
  }

  if (items.length === 0) return null;

  const hiddenCount =
    !showAll && items.length > DEFAULT_RECENT_ACTIVITY_COUNT
      ? items.length - DEFAULT_RECENT_ACTIVITY_COUNT
      : 0;
  const visible = hiddenCount > 0 ? items.slice(-DEFAULT_RECENT_ACTIVITY_COUNT) : items;

  return (
    <div className="grid min-w-0 gap-1.5" data-slot="flow-step-recent-activity">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{t`Recent activity`}</span>
        <div className="flex items-center gap-2">
          {items.length > DEFAULT_RECENT_ACTIVITY_COUNT ? (
            <Button
              className="h-auto cursor-pointer p-0 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setShowAll((prev) => !prev)}
              size="xs"
              type="button"
              variant="link"
            >
              {showAll
                ? t`Show latest ${ph({ count: DEFAULT_RECENT_ACTIVITY_COUNT })}`
                : t`Show earlier (${ph({ count: hiddenCount })})`}
            </Button>
          ) : null}
          {onOpenTranscript ? (
            <Button
              className="h-auto cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
              onClick={onOpenTranscript}
              size="xs"
              type="button"
              variant="link"
            >
              {t`Open transcript`}
              <ArrowUpRightIcon aria-hidden="true" className="size-3" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="min-w-0 divide-y divide-border/60 border-y border-border/60">
        {visible.map((item) => {
          if (item.kind === 'reasoning') {
            return (
              <div className="min-w-0 py-1.5" key={item.id}>
                <TranscriptReasoningPassage
                  durationMs={item.durationMs}
                  id={`step-activity-${item.id}`}
                  text={item.text}
                />
              </div>
            );
          }
          if (item.kind === 'tool') {
            return (
              <div className="min-w-0 py-1" key={item.id}>
                <ClioToolInvocation compact sessionId={childSessionId} tool={item.tool} />
              </div>
            );
          }
          if (item.kind === 'error') {
            return (
              <div
                className="min-w-0 break-words py-1.5 text-xs leading-5 text-destructive"
                key={item.id}
              >
                <span className="font-medium">{t`Error:`}</span> {item.text}
              </div>
            );
          }
          return (
            <div className="min-w-0 py-1.5 text-xs leading-5 text-foreground/90" key={item.id}>
              <ContentMarkdown
                className="text-xs leading-5 [&_:first-child]:mt-0 [&_:last-child]:mb-0 [&_p]:my-1"
                controls={false}
              >
                {item.text}
              </ContentMarkdown>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ParentFlowRefreshNotice({
  error,
  isReloading,
  onReload,
}: {
  error?: string;
  isReloading: boolean;
  onReload: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="min-w-0 break-words">
        {error
          ? t`Could not refresh flow details: ${ph({ error })}`
          : t`Could not refresh flow details. Reload to try again.`}
      </span>
      <Button
        className="h-auto shrink-0 cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
        disabled={isReloading}
        onClick={onReload}
        size="xs"
        type="button"
        variant="link"
      >
        {isReloading ? t`Reloading…` : t`Reload`}
      </Button>
    </div>
  );
}

function singleStepOutputEmptyMessage(
  name: string,
  status: FlowState,
  isWorking: boolean,
  isChildBacked: boolean,
  hasActivity: boolean,
): string {
  if (status.value === 'waiting_user') {
    return t`Waiting for input before ${ph({ name })} can finish.`;
  }
  if (isWorking) {
    return t`Hasn't returned yet. ${ph({ name })} is still working.`;
  }
  if (status.tone === 'unknown') {
    return t`State is not confirmed, so no output is inferred.`;
  }
  if (
    isChildBacked &&
    (status.tone === 'done' || status.tone === 'partial' || status.tone === 'blocked')
  ) {
    return hasActivity
      ? t`No direct output or linked output run was recorded for ${ph({ name })}, so output is not inferred from the child transcript. Inspect Recent activity or open the transcript.`
      : t`No direct output or linked output run was recorded for ${ph({ name })}, so output is not inferred from the child transcript. Open the transcript to inspect it directly.`;
  }
  return t`No output was recorded.`;
}

function WorkflowStepBand({
  step,
  elapsed,
  flowHandle,
  model,
  flows,
  questions,
  sessionId,
  onOpenHandle,
  onClose,
}: {
  step: FlowStep;
  elapsed?: number;
  flowHandle?: string;
  model?: string;
  flows?: ReadonlyMap<string, FlowInfo>;
  questions: readonly FlowQuestion[];
  sessionId?: string;
  onOpenHandle: (handle: string) => void;
  onClose: () => void;
}) {
  const name = step.label ?? step.id;
  const isWorking = ['running', 'waiting', 'proposed'].includes(step.status.tone);
  const workspaceId = useLiveStore((state) =>
    sessionId ? (state.entities.sessions[sessionId]?.workspace_id ?? '') : '',
  );
  const showTurnHistory = shouldShowTurnHistory(step.turns);
  const turn1Entry = useMemo(() => {
    const matches = (step.turns ?? []).filter((entry) => entry.turn === 1);
    return matches.length === 1 ? matches[0] : undefined;
  }, [step.turns]);
  const needsFirstTurnInput = !showTurnHistory || Boolean(turn1Entry);
  const firstTurnInputHandle = showTurnHistory
    ? turn1Entry
      ? turn1Entry.handle || step.handle
      : undefined
    : step.handle;
  const turnHandle = useMemo(
    () => [...(step.turns ?? [])].reverse().find((entry) => entry.handle)?.handle,
    [step.turns],
  );
  const transcriptHandle = step.handle || turnHandle;
  const discoveredChild = useTaskChildSession(
    transcriptHandle,
    Boolean(transcriptHandle) && !step.childSessionId,
  );
  const childSessionId = step.childSessionId || discoveredChild || undefined;

  const hasWrittenInput = hasExplicitPayload(step.input);
  const fetchedInput = useFlowTaskInput(
    sessionId,
    firstTurnInputHandle,
    !hasWrittenInput &&
      needsFirstTurnInput &&
      step.kind !== 'action' &&
      Boolean(firstTurnInputHandle),
  );

  const stepKey = step.handle || turnHandle || step.id;
  const parentFlow = useParentFlowRefresh(sessionId, flowHandle, childSessionId, stepKey);
  const liveTranscript = useLiveSessionTranscript(workspaceId, childSessionId, 'flow-step', {
    onAuthoritativeRestore: parentFlow.refresh,
  });
  const handleReload = () => {
    liveTranscript.reload({ refreshParent: false });
    parentFlow.refresh();
  };
  const isReloading = liveTranscript.isReloading || parentFlow.isRefreshing;
  const activity = useMemo(
    () => extractRecentActivity(liveTranscript.messages, liveTranscript.entities.tools),
    [liveTranscript.messages, liveTranscript.entities.tools],
  );
  const visibleRuns = useMemo(
    () => indexVisibleRunEvidence(liveTranscript.messages),
    [liveTranscript.messages],
  );
  const transcriptEvidence = useMemo(
    () => buildTranscriptRunEvidence(childSessionId, liveTranscript, visibleRuns),
    [childSessionId, liveTranscript, visibleRuns],
  );

  const directOutputText =
    typeof step.output === 'string' ? step.output.trim() || undefined : undefined;
  const directOutputRaw = hasExplicitPayload(step.output) ? step.output : undefined;
  const hasDirectOutput = directOutputRaw !== undefined;
  const isChildStep =
    Boolean(childSessionId) ||
    (Boolean(step.handle) && step.kind !== 'tool' && step.kind !== 'action');

  const parsedInput = useMemo(() => {
    if (hasWrittenInput) return { raw: step.input, text: undefined };
    if (fetchedInput.data) return parseDelegatedInput(fetchedInput.data);
    return { raw: undefined, text: undefined };
  }, [hasWrittenInput, step.input, fetchedInput.data]);

  const turnRows = useMemo(
    () =>
      showTurnHistory ? buildStepTurnRows(step.turns!, transcriptEvidence, parsedInput) : [],
    [parsedInput, showTurnHistory, step.turns, transcriptEvidence],
  );
  const showStepInputWithTurns = useMemo(
    () => showTurnHistory && hasWrittenInput && !turnRowsDisplayInput(turnRows, step.input),
    [hasWrittenInput, showTurnHistory, step.input, turnRows],
  );
  const showStepOutputWithTurns = useMemo(
    () =>
      showTurnHistory &&
      hasDirectOutput &&
      !latestTurnDisplaysOutput(turnRows, directOutputRaw),
    [directOutputRaw, hasDirectOutput, showTurnHistory, turnRows],
  );

  const badge = step.forkOf
    ? t`Fork`
    : step.kind === 'flow'
      ? t`Flow`
      : step.kind === 'editor'
        ? t`Editor`
        : step.addedBy
          ? step.kind === 'proposal'
            ? t`Proposed`
            : t`Added`
          : undefined;

  const subtext = flowStepSubtext(step);
  const showInput = step.kind !== 'action' || hasWrittenInput;
  const showOutput = Boolean(
    step.handle || childSessionId || hasDirectOutput || (isWorking && step.kind !== 'tool'),
  );
  const showActionDetail = step.kind === 'action' && !showOutput;
  const noteLines = step.note
    ? step.note
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return (
    <StepBandFrame
      badge={badge}
      handle={step.handle}
      muted={step.muted}
      name={name}
      onClose={onClose}
      onOpenHandle={onOpenHandle}
      status={step.status}
      subtext={subtext}
      time={rowDuration(elapsed)}
    >
      {showActionDetail ? (
        <div className="grid min-w-0 gap-1.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
            {step.status.tone === 'partial'
              ? t`Open review notes`
              : step.status.tone === 'failed'
                ? t`What failed`
                : t`Details`}
          </div>
          {step.status.tone === 'partial' ? (
            <p className="text-xs leading-relaxed text-foreground/90">
              {noteLines.length > 0
                ? t`The reviewer raised open points on the final draft, which were included with the report:`
                : t`The reviewer raised open points on the final draft, which were included with the report.`}
            </p>
          ) : step.status.tone === 'failed' && noteLines.length === 0 ? (
            <p className="text-xs leading-relaxed text-foreground/90">
              {t`This step could not finish, and no error detail was recorded.`}
            </p>
          ) : step.status.tone === 'done' && noteLines.length === 0 ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t`Completed without additional notes.`}
            </p>
          ) : null}
          {noteLines.length === 1 ? (
            <p className="break-words text-xs leading-relaxed text-foreground/90">
              {noteLines[0]}
            </p>
          ) : noteLines.length > 1 ? (
            <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-foreground/90">
              {noteLines.map((line, index) => (
                <li className="break-words" key={index}>
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {showStepInputWithTurns ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Step input`}
          label={t`Step input`}
          previewLines={3}
          raw={step.input}
        />
      ) : null}

      {showTurnHistory ? (
        <StepTurnsSection
          earlier={liveTranscript.earlier}
          flowRefreshError={parentFlow.error}
          flowRefreshFailed={parentFlow.failed}
          isFetchingInput={needsFirstTurnInput && fetchedInput.isFetching}
          isReloading={isReloading}
          name={name}
          onOpenTranscript={
            !step.handle && turnHandle ? () => onOpenHandle(turnHandle) : undefined
          }
          onReload={handleReload}
          stepKey={step.handle || turnHandle || step.id}
          transcriptEvidence={transcriptEvidence}
          turnRows={turnRows}
        />
      ) : parentFlow.failed ? (
        <ParentFlowRefreshNotice
          error={parentFlow.error}
          isReloading={isReloading}
          onReload={handleReload}
        />
      ) : null}

      {showStepOutputWithTurns ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Step output`}
          label={t`Step output`}
          previewLines={4}
          raw={directOutputRaw}
          text={directOutputText}
        />
      ) : null}

      {!showTurnHistory && showInput ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Input`}
          emptyMessage={
            !step.handle && !hasWrittenInput
              ? t`Not started yet.`
              : fetchedInput.isFetching
                ? t`Loading the input…`
                : t`No input was recorded here.`
          }
          label={t`Input`}
          previewLines={3}
          raw={parsedInput.raw}
          text={parsedInput.text}
        />
      ) : null}

      {!showTurnHistory && (step.handle || childSessionId) ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity}
          onOpenTranscript={step.handle ? () => onOpenHandle(step.handle!) : undefined}
        />
      ) : null}

      {!showTurnHistory && showOutput ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Output`}
          emptyMessage={singleStepOutputEmptyMessage(
            name,
            step.status,
            isWorking,
            isChildStep,
            activity.length > 0,
          )}
          label={t`Output`}
          previewLines={4}
          raw={directOutputRaw}
          text={directOutputText}
        />
      ) : null}

      <StepQuestions
        questions={questions.filter((question) => question.step === (step.forkOf ?? step.id))}
      />

      {(step.targetLabel ||
        model ||
        step.forkOf ||
        step.asked ||
        (step.note && !showActionDetail) ||
        step.handle) ? (
        <div className="grid min-w-0 gap-0.5 border-t border-border/60 pt-2">
          {step.asked ? <Fact label={t`Investigates`}>{step.asked}</Fact> : null}
          {step.targetLabel ? (
            <Fact
              label={
                step.kind === 'flow' ? t`Flow` : step.kind === 'tool' ? t`Tool` : t`Agent`
              }
            >
              {step.kind === 'flow' ? (
                <FlowName info={flows?.get(step.target)} name={step.targetLabel} />
              ) : (
                step.targetLabel
              )}
            </Fact>
          ) : null}
          {model ? <Fact label={t`Model`}>{model}</Fact> : null}
          {step.forkOf ? <Fact label={t`Fork of`}>{step.forkOf}</Fact> : null}
          {step.alsoWaitsOn?.length ? (
            <Fact label={t`Also waits on its forks`}>{step.alsoWaitsOn.join(', ')}</Fact>
          ) : null}
          {step.forkOf && step.note ? (
            <Fact label={t`Fork note`}>{step.note}</Fact>
          ) : step.addedBy && !step.replacesOriginal ? (
            <Fact label={step.kind === 'proposal' ? t`Proposed by` : t`Added by`}>
              {step.addedBy}
              {step.note ? `: ${step.note}` : ''}
            </Fact>
          ) : step.note && !showActionDetail ? (
            <Fact label={t`What happened`}>{step.note}</Fact>
          ) : null}
          <StepFolder handle={step.handle} name={name} />
        </div>
      ) : null}
    </StepBandFrame>
  );
}

function MemberStepBand({
  member,
  elapsed,
  flowHandle,
  flows,
  model,
  sessionId,
  onOpenHandle,
  onClose,
}: {
  member: FlowMember;
  flowHandle?: string;
  model?: string;
  sessionId?: string;
  elapsed?: number;
  flows?: ReadonlyMap<string, FlowInfo>;
  onOpenHandle: (handle: string) => void;
  onClose: () => void;
}) {
  const name = member.perspective?.trim() || member.label;
  const isWorking = ['running', 'waiting', 'proposed'].includes(member.status.tone);
  const workspaceId = useLiveStore((state) =>
    sessionId ? (state.entities.sessions[sessionId]?.workspace_id ?? '') : '',
  );
  const showTurnHistory = shouldShowTurnHistory(member.turns);
  const turn1Entry = useMemo(() => {
    const matches = (member.turns ?? []).filter((entry) => entry.turn === 1);
    return matches.length === 1 ? matches[0] : undefined;
  }, [member.turns]);
  const needsFirstTurnInput = !showTurnHistory || Boolean(turn1Entry);
  const firstTurnInputHandle = showTurnHistory
    ? turn1Entry
      ? turn1Entry.handle || member.handle
      : undefined
    : member.handle;
  const turnHandle = useMemo(
    () => [...(member.turns ?? [])].reverse().find((entry) => entry.handle)?.handle,
    [member.turns],
  );
  const transcriptHandle = member.handle || turnHandle;
  const discoveredChild = useTaskChildSession(
    transcriptHandle,
    Boolean(transcriptHandle) && !member.childSessionId,
  );
  const childSessionId = member.childSessionId || discoveredChild || undefined;

  const hasWrittenInput = hasExplicitPayload(member.input);
  const fetchedInput = useFlowTaskInput(
    sessionId,
    firstTurnInputHandle,
    !hasWrittenInput && needsFirstTurnInput && Boolean(firstTurnInputHandle),
  );

  const stepKey = member.handle || turnHandle || member.key;
  const parentFlow = useParentFlowRefresh(sessionId, flowHandle, childSessionId, stepKey);
  const liveTranscript = useLiveSessionTranscript(workspaceId, childSessionId, 'flow-step', {
    onAuthoritativeRestore: parentFlow.refresh,
  });
  const handleReload = () => {
    liveTranscript.reload({ refreshParent: false });
    parentFlow.refresh();
  };
  const isReloading = liveTranscript.isReloading || parentFlow.isRefreshing;
  const activity = useMemo(
    () => extractRecentActivity(liveTranscript.messages, liveTranscript.entities.tools),
    [liveTranscript.messages, liveTranscript.entities.tools],
  );
  const visibleRuns = useMemo(
    () => indexVisibleRunEvidence(liveTranscript.messages),
    [liveTranscript.messages],
  );
  const transcriptEvidence = useMemo(
    () => buildTranscriptRunEvidence(childSessionId, liveTranscript, visibleRuns),
    [childSessionId, liveTranscript, visibleRuns],
  );

  const directOutputText =
    typeof member.output === 'string' ? member.output.trim() || undefined : undefined;
  const directOutputRaw = hasExplicitPayload(member.output) ? member.output : undefined;
  const hasDirectOutput = directOutputRaw !== undefined;
  const isChildMember = Boolean(childSessionId || member.handle);

  const parsedInput = useMemo(() => {
    if (hasWrittenInput) return { raw: member.input, text: undefined };
    if (fetchedInput.data) return parseDelegatedInput(fetchedInput.data);
    return { raw: undefined, text: undefined };
  }, [hasWrittenInput, member.input, fetchedInput.data]);

  const turnRows = useMemo(
    () =>
      showTurnHistory ? buildStepTurnRows(member.turns!, transcriptEvidence, parsedInput) : [],
    [member.turns, parsedInput, showTurnHistory, transcriptEvidence],
  );
  const showMemberInputWithTurns = useMemo(
    () => showTurnHistory && hasWrittenInput && !turnRowsDisplayInput(turnRows, member.input),
    [hasWrittenInput, member.input, showTurnHistory, turnRows],
  );
  const showMemberOutputWithTurns = useMemo(
    () =>
      showTurnHistory &&
      hasDirectOutput &&
      !latestTurnDisplaysOutput(turnRows, directOutputRaw),
    [directOutputRaw, hasDirectOutput, showTurnHistory, turnRows],
  );

  return (
    <StepBandFrame
      badge={member.chosen ? t`Chosen` : undefined}
      handle={member.handle}
      name={name}
      onClose={onClose}
      onOpenHandle={onOpenHandle}
      status={member.status}
      time={rowDuration(elapsed)}
    >
      {showMemberInputWithTurns ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Recorded input`}
          label={t`Recorded input`}
          previewLines={3}
          raw={member.input}
        />
      ) : null}

      {showTurnHistory ? (
        <StepTurnsSection
          earlier={liveTranscript.earlier}
          flowRefreshError={parentFlow.error}
          flowRefreshFailed={parentFlow.failed}
          isFetchingInput={needsFirstTurnInput && fetchedInput.isFetching}
          isReloading={isReloading}
          name={name}
          onOpenTranscript={
            !member.handle && turnHandle ? () => onOpenHandle(turnHandle) : undefined
          }
          onReload={handleReload}
          stepKey={member.handle || turnHandle || member.key}
          transcriptEvidence={transcriptEvidence}
          turnRows={turnRows}
        />
      ) : parentFlow.failed ? (
        <ParentFlowRefreshNotice
          error={parentFlow.error}
          isReloading={isReloading}
          onReload={handleReload}
        />
      ) : null}

      {showMemberOutputWithTurns ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Recorded output`}
          label={t`Recorded output`}
          previewLines={4}
          raw={directOutputRaw}
          text={directOutputText}
        />
      ) : null}

      {!showTurnHistory ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Input`}
          emptyMessage={
            !member.handle && !hasWrittenInput
              ? t`Not started yet.`
              : fetchedInput.isFetching
                ? t`Loading the input…`
                : t`No input was recorded here.`
          }
          label={t`Input`}
          previewLines={3}
          raw={parsedInput.raw}
          text={parsedInput.text}
        />
      ) : null}

      {!showTurnHistory && (member.handle || childSessionId) ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity}
          onOpenTranscript={member.handle ? () => onOpenHandle(member.handle!) : undefined}
        />
      ) : null}

      {!showTurnHistory ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Output`}
          emptyMessage={singleStepOutputEmptyMessage(
            name,
            member.status,
            isWorking,
            isChildMember,
            activity.length > 0,
          )}
          label={t`Output`}
          previewLines={4}
          raw={directOutputRaw}
          text={directOutputText}
        />
      ) : null}

      <div className="grid min-w-0 gap-0.5 border-t border-border/60 pt-2">
        <Fact label={t`Agent`}>
          <FlowName info={flows?.get(member.target)} name={member.targetLabel} />
        </Fact>
        {model ? <Fact label={t`Model`}>{model}</Fact> : null}
        {member.perspective && member.perspective.trim() !== member.label ? (
          <Fact label={t`Asked to answer as`}>{member.perspective}</Fact>
        ) : null}
      </div>
    </StepBandFrame>
  );
}
