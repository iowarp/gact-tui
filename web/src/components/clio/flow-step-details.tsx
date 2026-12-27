import type { FlowCallTurn, FlowRunUsage, Message, ToolInvocation } from '@clio/core/v3';
import { ArrowUpRightIcon, ChevronRightIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useFlowTaskAnswer, useFlowTaskInput, useTaskChildSession } from '@/hooks/use-flow-run';
import type { EarlierMessages } from '@/hooks/use-earlier-messages';
import { useLiveSessionTranscript } from '@/hooks/use-live-session-transcript';
import { rowDuration, type FlowInfo } from '@/hooks/use-flow-presentation';
import { callModel } from '@/lib/flow-run-usage';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { useLiveStore } from '@/store/live-store';
import { ContentMarkdown } from './content-markdown';
import { isHarnessContinuationMessage } from './conversation-message-projection';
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
import { ClioStatus } from './status';
import { ClioToolInvocation } from './tool-invocation';
import { TranscriptReasoningPassage } from './transcript-reasoning-passage';
import { ph, plural, t } from '@lingui/core/macro';

const DEFAULT_RECENT_ACTIVITY_COUNT = 5;

type RecentActivityItem =
  | { kind: 'reasoning'; id: string; text: string; durationMs?: number }
  | { kind: 'tool'; id: string; tool: ToolInvocation }
  | { kind: 'text'; id: string; text: string };

/**
 * Extract chronological assistant transcript items for the Recent activity peek
 * (reasoning passages, tool calls, and intermediate assistant commentary),
 * omitting the final assistant answer block that is already shown in `Output`.
 */
function extractRecentActivity(
  messages: readonly Message[],
  toolsById: Record<string, ToolInvocation>,
  settled: boolean,
): { items: RecentActivityItem[]; finalAnswer: string } {
  const allTools = Object.values(toolsById);
  const assistantMessages = messages.filter((message) => message.role === 'assistant');
  const lastAssistant = assistantMessages.at(-1);

  let finalAnswer = '';
  let finalAnswerBlockId: string | undefined;
  if (lastAssistant) {
    for (let i = lastAssistant.blocks.length - 1; i >= 0; i -= 1) {
      const block = lastAssistant.blocks[i];
      if (block?.type === 'text' && block.text.trim()) {
        finalAnswer = block.text.trim();
        finalAnswerBlockId = block.id;
        break;
      }
    }
  }

  const items: RecentActivityItem[] = [];
  for (const message of assistantMessages) {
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
      } else if (block.type === 'text' && block.text.trim()) {
        if (settled && message.id === lastAssistant?.id && block.id === finalAnswerBlockId) {
          continue;
        }
        items.push({ kind: 'text', id: `${message.id}:${block.id}`, text: block.text.trim() });
      }
    }
  }

  return { items, finalAnswer };
}

/**
 * Lightweight message-reference slice for one chronological turn in a child
 * conversation transcript. Avoids concatenating or parsing every turn's full
 * text up front so 20+ turn follow-up calls stay fast and low-memory when
 * collapsed.
 */
interface ConversationTurnRef {
  promptText: string;
  assistantBlocks: Message['blocks'];
}

type ExtractedTranscriptTurns =
  | { kind: 'turns'; turns: readonly ConversationTurnRef[] }
  | { kind: 'ambiguous' };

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

function hasVisibleAssistantBlock(blocks: readonly Message['blocks'][number][]): boolean {
  return blocks.some(
    (block) =>
      (block.type === 'text' && Boolean(block.text.trim())) ||
      block.type === 'tool' ||
      block.type === 'reasoning',
  );
}

/**
 * Partition a complete child transcript into chronological assignment turns.
 *
 * When authoritative parent delegations (`isParentDelegation`, i.e.
 * `source === 'delegation'`) exist, ONLY those blocks define turn boundaries so
 * intervening human/composer feedback (`role: 'user'`) and ordinary injections
 * are never counted as assignment turns. When no delegation blocks exist,
 * retain legitimate ordinary user-only histories where boundaries are
 * unambiguous.
 */
function extractConversationTurnRefs(messages: readonly Message[]): ExtractedTranscriptTurns {
  const hasDelegation = messages.some((message) => message.blocks.some(isParentDelegation));

  if (hasDelegation) {
    const turns: ConversationTurnRef[] = [];
    let current: ConversationTurnRef | null = null;
    for (const message of messages) {
      if (message.role === 'user') {
        // Non-synthetic user input before the first delegation leaves 1-based
        // assignment numbering ambiguous (turn 1 vs pre-delegation feedback).
        if (!current && !isNonTurnUserMessage(message)) {
          return { kind: 'ambiguous' };
        }
        // Intervening human/composer feedback after a delegation is not a new assignment turn.
        continue;
      }
      if (message.role !== 'system' && message.role !== 'assistant') continue;
      if (!message.blocks.some(isParentDelegation)) {
        if (message.role === 'assistant') {
          if (!current) {
            if (hasVisibleAssistantBlock(message.blocks)) return { kind: 'ambiguous' };
            continue;
          }
          current.assistantBlocks.push(...message.blocks);
        }
        continue;
      }
      for (const block of message.blocks) {
        if (isParentDelegation(block)) {
          current = { promptText: block.text.trim(), assistantBlocks: [] };
          turns.push(current);
        } else if (message.role === 'assistant') {
          if (!current) {
            if (hasVisibleAssistantBlock([block])) return { kind: 'ambiguous' };
            continue;
          }
          current.assistantBlocks.push(block);
        }
      }
    }
    return { kind: 'turns', turns };
  }

  const turns: ConversationTurnRef[] = [];
  let current: ConversationTurnRef | null = null;
  for (const message of messages) {
    if (message.role === 'user') {
      if (isNonTurnUserMessage(message)) continue;
      current = { promptText: extractUserMessageText(message), assistantBlocks: [] };
      turns.push(current);
    } else if (message.role === 'assistant') {
      if (!current) {
        if (hasVisibleAssistantBlock(message.blocks)) return { kind: 'ambiguous' };
        continue;
      }
      current.assistantBlocks.push(...message.blocks);
    }
  }
  return { kind: 'turns', turns };
}

/** Resolve full prompt + final assistant answer for ONE opened turn only. */
function resolveConversationTurnText(ref: ConversationTurnRef | undefined): {
  userText: string;
  finalAnswer: string;
} {
  if (!ref) return { userText: '', finalAnswer: '' };
  let finalAnswer = '';
  for (let i = ref.assistantBlocks.length - 1; i >= 0; i -= 1) {
    const block = ref.assistantBlocks[i];
    if (block?.type === 'text' && block.text.trim()) {
      finalAnswer = block.text.trim();
      break;
    }
  }
  return { userText: ref.promptText, finalAnswer };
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
 * Whether a step or group member should render the per-turn history view.
 * Includes carried child follow-ups journaled as a single turn > 1 (e.g. `[2]`)
 * so they never fall back to the single-step layout and original turn-1 input.
 */
function shouldShowTurnHistory(turns: readonly FlowCallTurn[] | undefined): boolean {
  if (!turns || turns.length === 0) return false;
  return turns.length > 1 || turns.some((entry) => entry.turn > 1);
}

type TranscriptTurnEvidence =
  | { kind: 'full'; turns: readonly ConversationTurnRef[] }
  | { kind: 'partial'; reason: 'tail' | 'stalled' | 'gap'; error?: string }
  | { kind: 'ambiguous' }
  | { kind: 'loading' }
  | { kind: 'unavailable' };

function buildTranscriptTurnEvidence(
  childSessionId: string | undefined,
  liveTranscript: ReturnType<typeof useLiveSessionTranscript>,
  extractedTurns: ExtractedTranscriptTurns,
): TranscriptTurnEvidence {
  if (!childSessionId) return { kind: 'unavailable' };
  const { history } = liveTranscript;
  if (history.status === 'loading') return { kind: 'loading' };
  if (history.status === 'unavailable') return { kind: 'unavailable' };
  if (history.status === 'partial') {
    return { kind: 'partial', reason: history.reason, error: history.error };
  }
  if (extractedTurns.kind === 'ambiguous') return { kind: 'ambiguous' };
  return { kind: 'full', turns: extractedTurns.turns };
}

function resolveTranscriptTurnRef(
  evidence: TranscriptTurnEvidence,
  turnNumber: number,
): ConversationTurnRef | undefined {
  if (evidence.kind !== 'full') return undefined;
  if (!Number.isInteger(turnNumber) || turnNumber < 1) return undefined;
  return evidence.turns[turnNumber - 1];
}

function hasExplicitTurnInput(entry: FlowCallTurn): boolean {
  return entry.input !== undefined && entry.input !== null && entry.input !== '';
}

function explicitTurnOutputText(entry: FlowCallTurn): string | undefined {
  if (typeof entry.output === 'string' && entry.output.trim()) return entry.output.trim();
  return entry.answer?.trim() || undefined;
}

function hasExplicitTurnOutput(entry: FlowCallTurn): boolean {
  return entry.output !== undefined || Boolean(explicitTurnOutputText(entry));
}

function turnInputEmptyMessage(
  turnNumber: number,
  transcriptEvidence: TranscriptTurnEvidence,
  turnRef: ConversationTurnRef | undefined,
  isFetchingFirstInput: boolean,
): string {
  if (transcriptEvidence.kind === 'loading' || (turnNumber === 1 && isFetchingFirstInput)) {
    return t`Loading the input…`;
  }
  if (transcriptEvidence.kind === 'partial') {
    if (transcriptEvidence.reason === 'gap') {
      return t`Live transcript updates had a gap, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Reload or open the transcript.`;
    }
    if (transcriptEvidence.reason === 'stalled') {
      return t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Reload or open the transcript.`;
    }
    return t`Earlier transcript messages are not loaded, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Load earlier messages or open the transcript.`;
  }
  if (transcriptEvidence.kind === 'ambiguous') {
    return t`The child transcript does not have unambiguous turn boundaries for Turn ${ph({ number: turnNumber })}. Open the transcript to inspect it directly.`;
  }
  if (transcriptEvidence.kind === 'unavailable') {
    return t`This turn entry has no recorded input and no child transcript is available.`;
  }
  if (!turnRef) {
    return t`Turn ${ph({ number: turnNumber })} is not in the loaded child transcript, and no direct input was recorded on this turn.`;
  }
  return t`No input was recorded for Turn ${ph({ number: turnNumber })}.`;
}

function turnOutputEmptyMessage(
  name: string,
  turnNumber: number,
  turnSettled: boolean,
  transcriptEvidence: TranscriptTurnEvidence,
  turnRef: ConversationTurnRef | undefined,
): string {
  if (!turnSettled) {
    return t`Hasn't returned yet. ${ph({ name })} is still working.`;
  }
  if (transcriptEvidence.kind === 'loading') {
    return t`Loading the output…`;
  }
  if (transcriptEvidence.kind === 'partial') {
    if (transcriptEvidence.reason === 'gap') {
      return t`Live transcript updates had a gap, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Reload or open the transcript.`;
    }
    if (transcriptEvidence.reason === 'stalled') {
      return t`Earlier transcript messages could not be loaded completely, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Reload or open the transcript.`;
    }
    return t`Earlier transcript messages are not loaded, so Turn ${ph({ number: turnNumber })} cannot be matched by turn number. Load earlier messages or open the transcript.`;
  }
  if (transcriptEvidence.kind === 'ambiguous') {
    return t`The child transcript does not have unambiguous turn boundaries for Turn ${ph({ number: turnNumber })}. Open the transcript to inspect it directly.`;
  }
  if (transcriptEvidence.kind === 'unavailable') {
    return t`This turn entry has no recorded output and no child transcript is available.`;
  }
  if (!turnRef) {
    return t`Turn ${ph({ number: turnNumber })} is not in the loaded child transcript, and no direct output was recorded on this turn.`;
  }
  return t`No output was recorded for Turn ${ph({ number: turnNumber })}.`;
}

const PREVIEW_DELEGATION_PARSE_LIMIT = 4096;

/** Compute a cheap single-line preview for one collapsed turn row without parsing full text. */
function turnRowPreview(
  entry: FlowCallTurn,
  turnRef: ConversationTurnRef | undefined,
  fallbackLastOutputText?: string,
  fallbackFirstInput?: { raw?: unknown; text?: string },
): string {
  const directOutput = samplePayloadValue(entry.answer) || samplePayloadValue(entry.output);
  if (directOutput) return formatInlinePreview(directOutput);

  if (turnRef) {
    for (let i = turnRef.assistantBlocks.length - 1; i >= 0; i -= 1) {
      const block = turnRef.assistantBlocks[i];
      if (block?.type === 'text' && block.text.trim()) {
        return formatInlinePreview(block.text.slice(0, PREVIEW_SAMPLE_CHARS));
      }
    }
  }

  if (fallbackLastOutputText) {
    return formatInlinePreview(fallbackLastOutputText.slice(0, PREVIEW_SAMPLE_CHARS));
  }

  const directInput = samplePayloadValue(entry.input);
  if (directInput) return formatInlinePreview(directInput);

  if (turnRef?.promptText) {
    const sample =
      turnRef.promptText.length <= PREVIEW_DELEGATION_PARSE_LIMIT
        ? delegationPrompt(turnRef.promptText)
        : turnRef.promptText.slice(0, PREVIEW_SAMPLE_CHARS);
    if (sample.trim()) return formatInlinePreview(sample.slice(0, PREVIEW_SAMPLE_CHARS));
  }

  if (fallbackFirstInput?.text) {
    return formatInlinePreview(fallbackFirstInput.text.slice(0, PREVIEW_SAMPLE_CHARS));
  }
  if (fallbackFirstInput?.raw !== undefined) {
    const sampled = samplePayloadValue(fallbackFirstInput.raw);
    if (sampled) return formatInlinePreview(sampled);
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

/** Lazily mounted body for a single expanded turn: only parses & renders while open. */
function StepTurnBody({
  name,
  entry,
  allowStepOutputFallback,
  turnRef,
  transcriptEvidence,
  turnSettled,
  fallbackFirstInput,
  directStepOutputText,
  directStepOutputRaw,
  isFetchingInput,
}: {
  name: string;
  entry: FlowCallTurn;
  allowStepOutputFallback: boolean;
  turnRef: ConversationTurnRef | undefined;
  transcriptEvidence: TranscriptTurnEvidence;
  turnSettled: boolean;
  fallbackFirstInput: { raw?: unknown; text?: string };
  directStepOutputText?: string;
  directStepOutputRaw?: unknown;
  isFetchingInput: boolean;
}) {
  const { inputParsed, outputText, outputRaw } = useMemo(() => {
    const transcriptTurn = resolveConversationTurnText(turnRef);
    const hasDirectInput = hasExplicitTurnInput(entry);
    const hasFallbackFirst =
      entry.turn === 1 &&
      (fallbackFirstInput.raw !== undefined || Boolean(fallbackFirstInput.text?.trim()));
    const resolvedInput = hasDirectInput
      ? { raw: entry.input, text: undefined }
      : hasFallbackFirst
        ? fallbackFirstInput
        : transcriptTurn.userText
          ? parseDelegatedInput(transcriptTurn.userText)
          : { raw: undefined, text: undefined };

    const directOutputText = explicitTurnOutputText(entry);
    const resolvedOutputText =
      directOutputText ||
      transcriptTurn.finalAnswer ||
      (allowStepOutputFallback ? directStepOutputText : undefined);
    const resolvedOutputRaw =
      entry.output !== undefined
        ? entry.output
        : resolvedOutputText ?? (allowStepOutputFallback ? directStepOutputRaw : undefined);

    return {
      inputParsed: resolvedInput,
      outputText: resolvedOutputText,
      outputRaw: resolvedOutputRaw,
    };
  }, [
    allowStepOutputFallback,
    directStepOutputRaw,
    directStepOutputText,
    entry,
    fallbackFirstInput,
    turnRef,
  ]);

  const turnNumber = entry.turn;

  return (
    <div className="grid min-w-0 gap-3 pb-3 pl-5 pt-1" data-slot="flow-step-turn-body">
      <FlowPayloadSection
        dialogTitle={t`${ph({ name })}, Turn ${ph({ number: turnNumber })}: Input`}
        emptyMessage={turnInputEmptyMessage(
          turnNumber,
          transcriptEvidence,
          turnRef,
          isFetchingInput,
        )}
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
          turnSettled,
          transcriptEvidence,
          turnRef,
        )}
        label={t`Output`}
        previewLines={4}
        raw={outputRaw}
        text={outputText}
      />
    </div>
  );
}

const SCROLLABLE_TURNS_THRESHOLD = 8;

function StepTurnsSection({
  stepKey,
  name,
  turns,
  transcriptEvidence,
  earlier,
  onReloadTranscript,
  isReloadingTranscript,
  fallbackFirstInput,
  directStepOutputText,
  directStepOutputRaw,
  stepSettled,
  isFetchingInput,
  onOpenTranscript,
}: {
  stepKey: string;
  name: string;
  turns: readonly FlowCallTurn[];
  transcriptEvidence: TranscriptTurnEvidence;
  earlier?: EarlierMessages;
  onReloadTranscript?: () => void;
  isReloadingTranscript?: boolean;
  fallbackFirstInput: { raw?: unknown; text?: string };
  directStepOutputText?: string;
  directStepOutputRaw?: unknown;
  stepSettled: boolean;
  isFetchingInput: boolean;
  onOpenTranscript?: () => void;
}) {
  const ordered = useMemo(() => [...turns].sort((a, b) => a.turn - b.turn), [turns]);
  const latestTurn = ordered.at(-1)?.turn;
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
  const scrollable = ordered.length > SCROLLABLE_TURNS_THRESHOLD;
  const userInteractedRef = useRef(false);
  const hasTranscript = transcriptEvidence.kind === 'full' && transcriptEvidence.turns.length > 0;
  const needsTranscriptEvidence = useMemo(
    () =>
      ordered.some((entry, index) => {
        const isLast = index === ordered.length - 1;
        const status = flowCallStatus(entry.status, entry.outcome);
        const turnSettled = !['running', 'waiting', 'proposed'].includes(status.tone);
        const hasInput =
          hasExplicitTurnInput(entry) ||
          (entry.turn === 1 &&
            (fallbackFirstInput.raw !== undefined || Boolean(fallbackFirstInput.text?.trim())));
        const hasOutput =
          !turnSettled ||
          hasExplicitTurnOutput(entry) ||
          (isLast &&
            stepSettled &&
            (directStepOutputRaw !== undefined || Boolean(directStepOutputText)));
        return !hasInput || !hasOutput;
      }),
    [directStepOutputRaw, directStepOutputText, fallbackFirstInput, ordered, stepSettled],
  );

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
          {plural(ordered.length, { one: '# turn', other: '# turns' })}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {transcriptEvidence.kind === 'partial' &&
          transcriptEvidence.reason !== 'gap' &&
          needsTranscriptEvidence &&
          earlier?.hasEarlier ? (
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
          {transcriptEvidence.kind === 'partial' &&
          (transcriptEvidence.reason === 'gap' || transcriptEvidence.reason === 'stalled') &&
          needsTranscriptEvidence &&
          onReloadTranscript ? (
            <Button
              className="h-auto cursor-pointer gap-0.5 p-0 text-xs font-medium text-primary hover:underline"
              disabled={isReloadingTranscript}
              onClick={onReloadTranscript}
              size="xs"
              type="button"
              variant="link"
            >
              {isReloadingTranscript ? t`Reloading transcript…` : t`Reload transcript`}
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

      {(transcriptEvidence.kind === 'partial' || transcriptEvidence.kind === 'ambiguous') &&
      needsTranscriptEvidence ? (
        <p
          className="text-xs leading-relaxed text-muted-foreground"
          data-slot="flow-step-turns-partial-note"
        >
          {transcriptEvidence.kind === 'ambiguous'
            ? t`The child transcript does not have unambiguous turn boundaries, so prompts and outputs cannot be matched by turn number. Open the transcript to inspect it directly.`
            : transcriptEvidence.reason === 'gap'
              ? t`Live transcript updates had a gap, so prompts and outputs cannot be matched by turn number. Reload or open the transcript.`
              : transcriptEvidence.error
                ? t`Could not load earlier transcript messages: ${ph({ error: transcriptEvidence.error })}`
                : t`Only the latest page of the child transcript is loaded. Load earlier messages or open the transcript to match prompts and outputs by turn number.`}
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
        {ordered.map((entry, index) => {
          const turnNumber = entry.turn;
          const isOpen = openTurns.has(turnNumber);
          const isLast = index === ordered.length - 1;
          const status = flowCallStatus(entry.status, entry.outcome);
          const turnSettled = !['running', 'waiting', 'proposed'].includes(status.tone);
          const allowStepOutputFallback = isLast && turnSettled && stepSettled;
          const duration = rowDuration(turnDurationMs(entry.started_at, entry.completed_at));
          const turnRef = resolveTranscriptTurnRef(transcriptEvidence, turnNumber);
          const preview = isOpen
            ? ''
            : turnRowPreview(
                entry,
                turnRef,
                allowStepOutputFallback ? directStepOutputText : undefined,
                turnNumber === 1 ? fallbackFirstInput : undefined,
              );

          return (
            <div
              className="min-w-0"
              data-open={isOpen ? 'true' : 'false'}
              data-slot="flow-step-turn"
              key={`${entry.invocation || entry.handle || 'turn'}:${turnNumber}`}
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
                  allowStepOutputFallback={allowStepOutputFallback}
                  directStepOutputRaw={directStepOutputRaw}
                  directStepOutputText={directStepOutputText}
                  entry={entry}
                  fallbackFirstInput={fallbackFirstInput}
                  isFetchingInput={isFetchingInput}
                  name={name}
                  transcriptEvidence={transcriptEvidence}
                  turnRef={turnRef}
                  turnSettled={turnSettled}
                />
              ) : null}
            </div>
          );
        })}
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
  flows,
  usage,
  questions = [],
  sessionId,
  onOpenHandle,
  onClose,
}: {
  pick: FlowPick;
  sessionId?: string;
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

function WorkflowStepBand({
  step,
  elapsed,
  model,
  flows,
  questions,
  sessionId,
  onOpenHandle,
  onClose,
}: {
  step: FlowStep;
  elapsed?: number;
  model?: string;
  flows?: ReadonlyMap<string, FlowInfo>;
  questions: readonly FlowQuestion[];
  sessionId?: string;
  onOpenHandle: (handle: string) => void;
  onClose: () => void;
}) {
  const name = step.label ?? step.id;
  const settled = !['running', 'waiting', 'proposed'].includes(step.status.tone);
  const workspaceId = useLiveStore((state) =>
    sessionId ? (state.entities.sessions[sessionId]?.workspace_id ?? '') : '',
  );
  const showTurnHistory = shouldShowTurnHistory(step.turns);
  const needsFirstTurnInput = !showTurnHistory || Boolean(step.turns?.some((entry) => entry.turn === 1));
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

  const hasWrittenInput = step.input !== undefined && step.input !== null && step.input !== '';
  const fetchedInput = useFlowTaskInput(
    sessionId,
    step.handle,
    !hasWrittenInput && needsFirstTurnInput && step.kind !== 'action' && Boolean(step.handle),
  );

  const liveTranscript = useLiveSessionTranscript(workspaceId, childSessionId, 'flow-step');
  const activity = useMemo(
    () => extractRecentActivity(liveTranscript.messages, liveTranscript.entities.tools, settled),
    [liveTranscript.messages, liveTranscript.entities.tools, settled],
  );
  const conversationTurnRefs = useMemo(
    () => extractConversationTurnRefs(liveTranscript.messages),
    [liveTranscript.messages],
  );
  const transcriptEvidence = useMemo(
    () => buildTranscriptTurnEvidence(childSessionId, liveTranscript, conversationTurnRefs),
    [childSessionId, conversationTurnRefs, liveTranscript],
  );

  const directOutputText = typeof step.output === 'string' ? step.output.trim() : undefined;
  const hasDirectOutput = Boolean(directOutputText) || step.output !== undefined;
  const fallbackAnswer = useFlowTaskAnswer(
    step.handle,
    !showTurnHistory && Boolean(step.handle) && !hasDirectOutput && !childSessionId,
    settled,
  );

  const parsedInput = useMemo(() => {
    if (hasWrittenInput) return { raw: step.input, text: undefined };
    if (fetchedInput.data) return parseDelegatedInput(fetchedInput.data);
    return { raw: undefined, text: undefined };
  }, [hasWrittenInput, step.input, fetchedInput.data]);

  const outputText =
    directOutputText ||
    activity.finalAnswer ||
    fallbackAnswer.data?.trim() ||
    undefined;
  const outputRaw = step.output !== undefined ? step.output : outputText;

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
  const showInput = step.kind !== 'action';
  const showOutput = Boolean(step.handle || hasDirectOutput || (!settled && step.kind !== 'tool'));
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

      {showTurnHistory ? (
        <StepTurnsSection
          directStepOutputRaw={hasDirectOutput ? step.output : undefined}
          directStepOutputText={directOutputText}
          earlier={liveTranscript.earlier}
          fallbackFirstInput={parsedInput}
          isFetchingInput={needsFirstTurnInput && fetchedInput.isFetching}
          isReloadingTranscript={liveTranscript.transcript.isFetching}
          name={name}
          onOpenTranscript={
            !step.handle && turnHandle ? () => onOpenHandle(turnHandle) : undefined
          }
          onReloadTranscript={liveTranscript.reload}
          stepKey={step.handle || turnHandle || step.id}
          stepSettled={settled}
          transcriptEvidence={transcriptEvidence}
          turns={step.turns!}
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

      {!showTurnHistory && step.handle ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity.items}
          onOpenTranscript={() => onOpenHandle(step.handle!)}
        />
      ) : null}

      {!showTurnHistory && showOutput ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Output`}
          emptyMessage={
            !settled
              ? t`Hasn't returned yet. ${ph({ name })} is still working.`
              : fallbackAnswer.isFetching ||
                  (Boolean(childSessionId) && liveTranscript.transcript.isFetching)
                ? t`Loading the output…`
                : t`No output was recorded.`
          }
          label={t`Output`}
          previewLines={4}
          raw={outputRaw}
          text={outputText}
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
  flows,
  model,
  sessionId,
  onOpenHandle,
  onClose,
}: {
  member: FlowMember;
  model?: string;
  sessionId?: string;
  elapsed?: number;
  flows?: ReadonlyMap<string, FlowInfo>;
  onOpenHandle: (handle: string) => void;
  onClose: () => void;
}) {
  const name = member.perspective?.trim() || member.label;
  const settled = !['running', 'waiting', 'proposed'].includes(member.status.tone);
  const workspaceId = useLiveStore((state) =>
    sessionId ? (state.entities.sessions[sessionId]?.workspace_id ?? '') : '',
  );
  const showTurnHistory = shouldShowTurnHistory(member.turns);
  const needsFirstTurnInput = !showTurnHistory || Boolean(member.turns?.some((entry) => entry.turn === 1));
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

  const hasWrittenInput = member.input !== undefined && member.input !== null && member.input !== '';
  const fetchedInput = useFlowTaskInput(
    sessionId,
    member.handle,
    !hasWrittenInput && needsFirstTurnInput && Boolean(member.handle),
  );

  const liveTranscript = useLiveSessionTranscript(workspaceId, childSessionId, 'flow-step');
  const activity = useMemo(
    () => extractRecentActivity(liveTranscript.messages, liveTranscript.entities.tools, settled),
    [liveTranscript.messages, liveTranscript.entities.tools, settled],
  );
  const conversationTurnRefs = useMemo(
    () => extractConversationTurnRefs(liveTranscript.messages),
    [liveTranscript.messages],
  );
  const transcriptEvidence = useMemo(
    () => buildTranscriptTurnEvidence(childSessionId, liveTranscript, conversationTurnRefs),
    [childSessionId, conversationTurnRefs, liveTranscript],
  );

  const directOutputText = typeof member.output === 'string' ? member.output.trim() : undefined;
  const hasDirectOutput = Boolean(directOutputText) || member.output !== undefined;
  const fallbackAnswer = useFlowTaskAnswer(
    member.handle,
    !showTurnHistory && Boolean(member.handle) && !hasDirectOutput && !childSessionId,
    settled,
  );

  const parsedInput = useMemo(() => {
    if (hasWrittenInput) return { raw: member.input, text: undefined };
    if (fetchedInput.data) return parseDelegatedInput(fetchedInput.data);
    return { raw: undefined, text: undefined };
  }, [hasWrittenInput, member.input, fetchedInput.data]);

  const outputText =
    directOutputText ||
    activity.finalAnswer ||
    fallbackAnswer.data?.trim() ||
    undefined;
  const outputRaw = member.output !== undefined ? member.output : outputText;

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
      {showTurnHistory ? (
        <StepTurnsSection
          directStepOutputRaw={hasDirectOutput ? member.output : undefined}
          directStepOutputText={directOutputText}
          earlier={liveTranscript.earlier}
          fallbackFirstInput={parsedInput}
          isFetchingInput={needsFirstTurnInput && fetchedInput.isFetching}
          isReloadingTranscript={liveTranscript.transcript.isFetching}
          name={name}
          onOpenTranscript={
            !member.handle && turnHandle ? () => onOpenHandle(turnHandle) : undefined
          }
          onReloadTranscript={liveTranscript.reload}
          stepKey={member.handle || turnHandle || member.key}
          stepSettled={settled}
          transcriptEvidence={transcriptEvidence}
          turns={member.turns!}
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

      {!showTurnHistory && member.handle ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity.items}
          onOpenTranscript={() => onOpenHandle(member.handle!)}
        />
      ) : null}

      {!showTurnHistory ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name })}: Output`}
          emptyMessage={
            !settled
              ? t`Hasn't returned yet. ${ph({ name })} is still working.`
              : fallbackAnswer.isFetching ||
                  (Boolean(childSessionId) && liveTranscript.transcript.isFetching)
                ? t`Loading the output…`
                : t`No output was recorded.`
          }
          label={t`Output`}
          previewLines={4}
          raw={outputRaw}
          text={outputText}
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
