import type { FlowCallTurn, FlowRunUsage, Message, ToolInvocation } from '@clio/core/v3';
import { ArrowUpRightIcon, ChevronRightIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useFlowTaskAnswer, useFlowTaskInput, useTaskChildSession } from '@/hooks/use-flow-run';
import { useLiveSessionTranscript } from '@/hooks/use-live-session-transcript';
import { rowDuration, type FlowInfo } from '@/hooks/use-flow-presentation';
import { callModel } from '@/lib/flow-run-usage';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { useLiveStore } from '@/store/live-store';
import { ContentMarkdown } from './content-markdown';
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
import { isParentDelegation } from './parent-delegation';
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
  userMessages: Message[];
  assistantMessages: Message[];
}

function extractConversationTurnRefs(messages: readonly Message[]): ConversationTurnRef[] {
  const turns: ConversationTurnRef[] = [];
  let current: ConversationTurnRef | null = null;
  for (const message of messages) {
    if (message.role === 'user') {
      current = { userMessages: [message], assistantMessages: [] };
      turns.push(current);
    } else if (message.role === 'assistant') {
      const hasDelegation = message.blocks.some(
        (block) =>
          isParentDelegation(block) ||
          (block.type === 'injection' && /^Input:\r?\n```json\b/u.test(block.text.trimStart())),
      );
      if (hasDelegation) {
        current = { userMessages: [], assistantMessages: [message] };
        turns.push(current);
      } else {
        if (!current) {
          current = { userMessages: [], assistantMessages: [] };
          turns.push(current);
        }
        current.assistantMessages.push(message);
      }
    }
  }
  return turns;
}

/** Resolve full user prompt + final assistant answer for ONE opened turn only. */
function resolveConversationTurnText(ref: ConversationTurnRef | undefined): {
  userText: string;
  finalAnswer: string;
} {
  if (!ref) return { userText: '', finalAnswer: '' };
  let userText = ref.userMessages
    .flatMap((message) =>
      message.blocks.filter((block) => block.type === 'text').map((block) => block.text),
    )
    .join('\n')
    .trim();
  if (!userText) {
    userText = ref.assistantMessages
      .flatMap((message) =>
        message.blocks
          .filter(
            (block) =>
              isParentDelegation(block) ||
              (block.type === 'injection' && /^Input:\r?\n```json\b/u.test(block.text.trimStart())),
          )
          .map((block) => (block.type === 'injection' ? block.text.trim() : '')),
      )
      .filter(Boolean)
      .join('\n\n');
  }
  let finalAnswer = '';
  for (let m = ref.assistantMessages.length - 1; m >= 0 && !finalAnswer; m -= 1) {
    const blocks = ref.assistantMessages[m]!.blocks;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const block = blocks[i];
      if (block?.type === 'text' && block.text.trim()) {
        finalAnswer = block.text.trim();
        break;
      }
    }
  }
  return { userText, finalAnswer };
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
    for (let m = turnRef.assistantMessages.length - 1; m >= 0; m -= 1) {
      const blocks = turnRef.assistantMessages[m]!.blocks;
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const block = blocks[i];
        if (block?.type === 'text' && block.text.trim()) {
          return formatInlinePreview(block.text.slice(0, PREVIEW_SAMPLE_CHARS));
        }
      }
    }
  }

  if (fallbackLastOutputText) {
    return formatInlinePreview(fallbackLastOutputText.slice(0, PREVIEW_SAMPLE_CHARS));
  }

  const directInput = samplePayloadValue(entry.input);
  if (directInput) return formatInlinePreview(directInput);

  if (turnRef) {
    for (const message of turnRef.userMessages) {
      for (const block of message.blocks) {
        if (block.type === 'text' && block.text.trim()) {
          return formatInlinePreview(block.text.slice(0, PREVIEW_SAMPLE_CHARS));
        }
      }
    }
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
  index,
  isLast,
  turnRef,
  turnSettled,
  fallbackFirstInput,
  fallbackLastOutputText,
  fallbackLastOutputRaw,
  isFetchingInput,
  isFetchingTranscript,
}: {
  name: string;
  entry: FlowCallTurn;
  index: number;
  isLast: boolean;
  turnRef: ConversationTurnRef | undefined;
  turnSettled: boolean;
  fallbackFirstInput: { raw?: unknown; text?: string };
  fallbackLastOutputText?: string;
  fallbackLastOutputRaw?: unknown;
  isFetchingInput: boolean;
  isFetchingTranscript: boolean;
}) {
  const { inputParsed, outputText, outputRaw } = useMemo(() => {
    const transcriptTurn = resolveConversationTurnText(turnRef);
    const hasDirectInput =
      entry.input !== undefined && entry.input !== null && entry.input !== '';
    const hasFallbackFirst =
      index === 0 &&
      (fallbackFirstInput.raw !== undefined || Boolean(fallbackFirstInput.text?.trim()));
    const resolvedInput = hasDirectInput
      ? { raw: entry.input, text: undefined }
      : hasFallbackFirst
        ? fallbackFirstInput
        : transcriptTurn.userText
          ? parseDelegatedInput(transcriptTurn.userText)
          : { raw: undefined, text: undefined };

    const directOutputText =
      typeof entry.output === 'string' && entry.output.trim()
        ? entry.output.trim()
        : entry.answer?.trim() || undefined;
    const resolvedOutputText =
      directOutputText ||
      transcriptTurn.finalAnswer ||
      (isLast ? fallbackLastOutputText : undefined);
    const resolvedOutputRaw =
      entry.output !== undefined
        ? entry.output
        : resolvedOutputText ?? (isLast ? fallbackLastOutputRaw : undefined);

    return {
      inputParsed: resolvedInput,
      outputText: resolvedOutputText,
      outputRaw: resolvedOutputRaw,
    };
  }, [
    entry.answer,
    entry.input,
    entry.output,
    fallbackFirstInput,
    fallbackLastOutputRaw,
    fallbackLastOutputText,
    index,
    isLast,
    turnRef,
  ]);

  const turnNumber = entry.turn;

  return (
    <div className="grid min-w-0 gap-3 pb-3 pl-5 pt-1" data-slot="flow-step-turn-body">
      <FlowPayloadSection
        dialogTitle={t`${ph({ name })}, Turn ${ph({ number: turnNumber })}: Input`}
        emptyMessage={
          isFetchingTranscript || (index === 0 && isFetchingInput)
            ? t`Loading the input…`
            : t`No input was recorded here.`
        }
        label={t`Input`}
        previewLines={3}
        raw={inputParsed.raw}
        text={inputParsed.text}
      />

      <FlowPayloadSection
        dialogTitle={t`${ph({ name })}, Turn ${ph({ number: turnNumber })}: Output`}
        emptyMessage={
          !turnSettled
            ? t`Hasn't returned yet. ${ph({ name })} is still working.`
            : isFetchingTranscript
              ? t`Loading the output…`
              : t`No output was recorded.`
        }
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
  conversationTurnRefs,
  fallbackFirstInput,
  fallbackLastOutputText,
  fallbackLastOutputRaw,
  isFetchingInput,
  isFetchingTranscript,
  onOpenTranscript,
}: {
  stepKey: string;
  name: string;
  turns: readonly FlowCallTurn[];
  conversationTurnRefs: readonly ConversationTurnRef[];
  fallbackFirstInput: { raw?: unknown; text?: string };
  fallbackLastOutputText?: string;
  fallbackLastOutputRaw?: unknown;
  isFetchingInput: boolean;
  isFetchingTranscript: boolean;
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
  const hasTranscript = conversationTurnRefs.length > 0;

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
          const duration = rowDuration(turnDurationMs(entry.started_at, entry.completed_at));
          const turnRef = conversationTurnRefs[index];
          const preview = isOpen
            ? ''
            : turnRowPreview(
                entry,
                turnRef,
                isLast ? fallbackLastOutputText : undefined,
                index === 0 ? fallbackFirstInput : undefined,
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
                  entry={entry}
                  fallbackFirstInput={fallbackFirstInput}
                  fallbackLastOutputRaw={fallbackLastOutputRaw}
                  fallbackLastOutputText={fallbackLastOutputText}
                  index={index}
                  isFetchingInput={isFetchingInput}
                  isFetchingTranscript={isFetchingTranscript}
                  isLast={isLast}
                  name={name}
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
  const discoveredChild = useTaskChildSession(
    step.handle,
    Boolean(step.handle) && !step.childSessionId,
  );
  const childSessionId = step.childSessionId || discoveredChild || undefined;

  const hasWrittenInput = step.input !== undefined && step.input !== null && step.input !== '';
  const fetchedInput = useFlowTaskInput(
    sessionId,
    step.handle,
    !hasWrittenInput && step.kind !== 'action' && Boolean(step.handle),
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

  const directOutputText = typeof step.output === 'string' ? step.output.trim() : undefined;
  const hasDirectOutput = Boolean(directOutputText) || step.output !== undefined;
  const fallbackAnswer = useFlowTaskAnswer(
    step.handle,
    Boolean(step.handle) && !hasDirectOutput && !childSessionId,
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
  const multiTurn = Boolean(step.turns && step.turns.length > 1);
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

      {multiTurn ? (
        <StepTurnsSection
          conversationTurnRefs={conversationTurnRefs}
          fallbackFirstInput={parsedInput}
          fallbackLastOutputRaw={outputRaw}
          fallbackLastOutputText={outputText}
          isFetchingInput={fetchedInput.isFetching}
          isFetchingTranscript={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          name={name}
          onOpenTranscript={
            !step.handle && step.turns?.at(-1)?.handle
              ? () => onOpenHandle(step.turns!.at(-1)!.handle!)
              : undefined
          }
          stepKey={step.handle || step.id}
          turns={step.turns!}
        />
      ) : null}

      {!multiTurn && showInput ? (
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

      {!multiTurn && step.handle ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity.items}
          onOpenTranscript={() => onOpenHandle(step.handle!)}
        />
      ) : null}

      {!multiTurn && showOutput ? (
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
  const discoveredChild = useTaskChildSession(
    member.handle,
    Boolean(member.handle) && !member.childSessionId,
  );
  const childSessionId = member.childSessionId || discoveredChild || undefined;

  const hasWrittenInput = member.input !== undefined && member.input !== null && member.input !== '';
  const fetchedInput = useFlowTaskInput(
    sessionId,
    member.handle,
    !hasWrittenInput && Boolean(member.handle),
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

  const directOutputText = typeof member.output === 'string' ? member.output.trim() : undefined;
  const hasDirectOutput = Boolean(directOutputText) || member.output !== undefined;
  const fallbackAnswer = useFlowTaskAnswer(
    member.handle,
    Boolean(member.handle) && !hasDirectOutput && !childSessionId,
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
  const multiTurn = Boolean(member.turns && member.turns.length > 1);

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
      {multiTurn ? (
        <StepTurnsSection
          conversationTurnRefs={conversationTurnRefs}
          fallbackFirstInput={parsedInput}
          fallbackLastOutputRaw={outputRaw}
          fallbackLastOutputText={outputText}
          isFetchingInput={fetchedInput.isFetching}
          isFetchingTranscript={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          name={name}
          onOpenTranscript={
            !member.handle && member.turns?.at(-1)?.handle
              ? () => onOpenHandle(member.turns!.at(-1)!.handle!)
              : undefined
          }
          stepKey={member.handle || member.key}
          turns={member.turns!}
        />
      ) : null}

      {!multiTurn ? (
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

      {!multiTurn && member.handle ? (
        <StepRecentActivity
          childSessionId={childSessionId}
          isPending={Boolean(childSessionId) && liveTranscript.transcript.isFetching}
          items={activity.items}
          onOpenTranscript={() => onOpenHandle(member.handle!)}
        />
      ) : null}

      {!multiTurn ? (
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
