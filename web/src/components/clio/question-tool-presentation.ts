import type { PendingInteraction, ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { interactionAnswerLabels, isCausalQuestionInteraction } from './agent-answer-domain';
import { ph, t, plural } from '@lingui/core/macro';
import { formatList } from '@clio/view-kit/react/locale-format';
import { stripInlineMarkdown } from '@clio/view-kit/react/format';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Extract the task handle returned by an ask_user / ask_question receipt, if any. */
function questionReceiptHandle(tool: ToolInvocation): string | undefined {
  let output = tool.output;
  if (Array.isArray(output) && output.length === 1) output = record(output[0])?.text;
  if (typeof output === 'string') {
    try {
      output = JSON.parse(output);
    } catch {
      output = undefined;
    }
  }
  const outer = record(output);
  const receipt = record(outer?.structuredContent) ?? record(outer?.structured_content) ?? outer;
  const candidate = receipt?.handle ?? receipt?.task_handle ?? receipt?.task_id;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
}

/** Extract all task handles a wait_tasks input or provenance attributes wait on. */
export function waitedTaskHandles(input: unknown): string[] {
  const rec = record(input);
  const inner = record(rec?.kwargs) ?? rec;
  const raw = inner?.tasks ?? inner?.handles ?? inner?.handle;
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  }
  return [];
}

/** Collect all task/question handles owned by questions in this conversation. */
export function questionTaskHandles(
  tools: readonly ToolInvocation[],
  interactions?: readonly PendingInteraction[],
): Set<string> {
  const handles = new Set<string>();
  for (const item of interactions ?? []) {
    if (item.kind !== 'question') continue;
    if (typeof item.id === 'string' && item.id) handles.add(item.id);
    if (typeof item.task_id === 'string' && item.task_id) handles.add(item.task_id);
  }
  for (const tool of tools) {
    if (tool.name !== 'ask_user' && tool.name !== 'ask_question') continue;
    const handle = questionReceiptHandle(tool);
    if (handle) handles.add(handle);
  }
  return handles;
}

/**
 * Shared rule across Transcript, Run detail log, and Activity:
 * CLIO waiting on its own question task (`wait_tasks`) is not a separate step
 * for the person — one question gets one row everywhere.
 */
export function isQuestionWaitTool(
  tool: ToolInvocation,
  tools: readonly ToolInvocation[],
  interactions?: readonly PendingInteraction[],
): boolean {
  if (tool.name !== 'wait_tasks') return false;
  if (tool.state === 'failed' || tool.state === 'denied') return false;
  const summaryIsQuestionWait =
    tool.presentation?.summary === 'Waiting for your answer' ||
    tool.presentation?.summary === 'Answer received';
  const hasAskTool = tools.some(
    (other) => other.name === 'ask_user' || other.name === 'ask_question',
  );
  if (summaryIsQuestionWait && hasAskTool) return true;
  const handles = waitedTaskHandles(tool.input);
  if (!handles.length) return false;
  const knownQuestionHandles = questionTaskHandles(tools, interactions);
  if (knownQuestionHandles.size > 0 && handles.every((handle) => knownQuestionHandles.has(handle))) {
    return true;
  }
  // Fallback while handles are still resolving: if the presentation itself names a question.
  const blocks = tool.presentation?.blocks ?? [];
  const hasQuestionBlock = blocks.some(
    (block) =>
      block.type === 'text' &&
      typeof block.text === 'string' &&
      (block.id.includes('question') || /waiting for your answer/iu.test(block.text)),
  );
  return hasQuestionBlock && hasAskTool;
}

function questionInput(tool: ToolInvocation): Record<string, unknown> | undefined {
  const input = record(tool.input);
  return record(input?.kwargs) ?? input;
}

function questions(tool: ToolInvocation): Record<string, unknown>[] {
  if (tool.name !== 'ask_user') return [];
  const input = questionInput(tool);
  const bundle = input?.questions;
  if (Array.isArray(bundle) && bundle.length) {
    const rows = bundle.map(record);
    if (rows.every((row) => typeof row?.question === 'string' && row.question.trim()))
      return rows as Record<string, unknown>[];
  }
  return typeof input?.question === 'string' && input.question.trim() ? [input] : [];
}

/** Name the authored questions rather than the transport's generic task operation. */
export function questionToolSummary(tool: ToolInvocation): string | undefined {
  const count = questions(tool).length;
  return count ? plural(count, { one: '# question', other: '# questions' }) : undefined;
}

/** First authored question text (markdown stripped), for Activity and list titles. */
export function questionToolTitle(tool: ToolInvocation): string | undefined {
  const rows = questions(tool);
  if (!rows.length) return undefined;
  const first = stripInlineMarkdown(String(rows[0]!.question)).trim();
  if (!first) return undefined;
  return rows.length === 1
    ? first
    : t({
        message: `${first} (+${rows.length - 1} more)`,
        comment: 'First question in a multi-question ask followed by how many more follow',
      });
}

/** The questions this call asked, linked by `source.invocation_id` (or its receipt's task handle). */
function questionLink(
  tool: ToolInvocation,
  interactions: readonly PendingInteraction[],
): { accepted: boolean; matches: PendingInteraction[] } {
  let output = tool.output;
  if (Array.isArray(output) && output.length === 1) output = record(output[0])?.text;
  if (typeof output === 'string') {
    try {
      output = JSON.parse(output);
    } catch {
      output = undefined;
    }
  }
  const outer = record(output);
  const receipt = record(outer?.structuredContent) ?? record(outer?.structured_content) ?? outer;
  // The server links a question to its call by `source.invocation_id`; older sessions
  // only carry the task handle from the call's receipt.
  const linked = interactions.filter(
    (row) => row.source.invocation_id === tool.id && isCausalQuestionInteraction(row),
  );
  const accepted = linked.length > 0 || (receipt?.kind === 'Question' && receipt.accepted === true);
  const matches = linked.length
    ? linked
    : accepted
      ? interactions.filter((row) => row.task_id === receipt?.handle)
      : [];
  return { accepted, matches };
}

export interface AnsweredQuestion {
  prompt: string;
  options: { label: string; description?: string; chosen: boolean }[];
}

export interface QuestionReading {
  framing?: string;
  reason?: string;
  questions: AnsweredQuestion[];
  /** What the person wrote rather than picked. */
  written: string[];
}

/** An answered ask, for its reader: each question, its options with the chosen ones, and any typed answer. */
export function answeredQuestionReading(
  tool: ToolInvocation,
  interactions: readonly PendingInteraction[] = [],
): QuestionReading | undefined {
  const rows = questions(tool);
  if (!rows.length || ['failed', 'denied', 'cancelled', 'unknown'].includes(tool.state)) return;
  const answers = questionLink(tool, interactions)
    .matches.filter((row) => row.status === 'answered')
    .flatMap(interactionAnswerLabels);
  if (!answers.length) return;
  const picked = new Set(answers);
  // Raw answer values the questions offered, so a pick is not read as typed text.
  const offered = new Set<string>();
  const option = (value: string, label: string, description?: string) => {
    offered.add(value);
    return { label, description, chosen: picked.has(value) };
  };
  const questionsRead = rows.map((question): AnsweredQuestion => {
    const options = Array.isArray(question.options)
      ? question.options.flatMap((value) => {
          const authored = record(value);
          return typeof authored?.label === 'string'
            ? [
                option(
                  authored.label,
                  authored.label,
                  typeof authored.description === 'string' && authored.description.trim()
                    ? authored.description
                    : undefined,
                ),
              ]
            : [];
        })
      : question.kind === 'confirmation'
        ? [option('Yes', t`Yes`), option('No', t`No`)]
        : [];
    return { prompt: String(question.question), options };
  });
  const input = questionInput(tool);
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
  return {
    framing: Array.isArray(input?.questions) ? text(input?.question) : undefined,
    reason: text(input?.reason),
    questions: questionsRead,
    written: answers.filter((answer) => !offered.has(answer)),
  };
}

/** Present current and retained ask_user calls from their exact typed arguments. */
export function withQuestionPresentation(
  tool: ToolInvocation,
  interactions: readonly PendingInteraction[] = [],
): ToolInvocation {
  const rows = questions(tool);
  const identity = tool.presentation?.blocks.find(
    (block) => block.id === tool.presentation?.subject && /^task-\d+-identity$/u.test(block.id),
  );
  if (tool.name === 'ask_user' && !rows.length && identity) {
    // A call with no question has nothing to name; the transport's "Task" is no target.
    return {
      ...tool,
      presentation: {
        ...tool.presentation!,
        subject: undefined,
        blocks: tool.presentation!.blocks.filter((block) => block !== identity),
      },
    };
  }
  if (rows.length && tool.state === 'failed') {
    // A rejected ask names the question it tried, not the transport's "Task".
    const prompt = stripInlineMarkdown(String(rows[0]!.question));
    const kept = (tool.presentation?.blocks ?? []).filter((block) => block.severity === 'error');
    return {
      ...tool,
      presentation: {
        ...tool.presentation,
        status: tool.presentation?.status ?? 'failed',
        action: t({ message: 'Ask', context: 'verb: tool action' }),
        subject: 'question-subject',
        summary: '',
        blocks: [{ id: 'question-subject', type: 'text', text: prompt }, ...kept],
      },
    };
  }
  if (!rows.length || ['failed', 'denied', 'cancelled', 'unknown'].includes(tool.state))
    return tool;
  const blocks: ToolPresentationBlock[] = rows.flatMap((question, index) => {
    const options = Array.isArray(question.options)
      ? question.options.flatMap((value) => {
          const option = record(value);
          return typeof option?.label === 'string'
            ? [
                option.label +
                  (typeof option.description === 'string' && option.description
                    ? `: ${option.description}`
                    : ''),
              ]
            : [];
        })
      : question.kind === 'confirmation'
        ? [t`Yes`, t`No`]
        : [];
    return [
      {
        id: `question-prompt-${index}`,
        type: 'text',
        label: rows.length === 1 ? t`Question` : t`Question ${ph({ number: index + 1 })}`,
        text:
          stripInlineMarkdown(String(question.question)) +
          (options.length
            ? `\n\n${t`Options:`}\n${options.map((option) => `• ${option}`).join('\n')}`
            : ''),
      },
    ];
  });
  const reason = questionInput(tool)?.reason;
  const framing = questionInput(tool)?.question;
  if (
    Array.isArray(questionInput(tool)?.questions) &&
    typeof framing === 'string' &&
    framing.trim()
  )
    blocks.unshift({ id: 'question-framing', type: 'text', text: framing });
  if (typeof reason === 'string' && reason.trim())
    blocks.push({ id: 'question-reason', type: 'text', label: t`Why I’m asking`, text: reason });
  const { accepted, matches } = questionLink(tool, interactions);
  const interaction = matches.find((row) => row.status === 'pending') ?? matches[0];
  // Once answered, the ask folds into the spec's decision row: "Answered · 2020–2023".
  const answers = matches
    .filter((row) => row.status === 'answered')
    .flatMap(interactionAnswerLabels);
  if (accepted) {
    const status = interaction?.status;
    blocks.push({
      id: 'question-state',
      type: 'text',
      label: t({ message: 'Answer', context: 'noun' }),
      text:
        status === 'pending'
          ? t`Waiting for your answer`
          : status === 'answered'
            ? formatList(answers) || t`Answered`
            : status === 'cancelled'
              ? t`Cancelled`
              : status === 'expired'
                ? t`Expired`
                : t`Answer requested at this step`,
    });
  }
  if (answers.length)
    blocks.unshift({ id: 'question-answer', type: 'text', text: formatList(answers) });
  return {
    ...tool,
    presentation: {
      ...tool.presentation,
      action: answers.length ? t`Answered` : t({ message: 'Ask', context: 'verb: tool action' }),
      subject: answers.length ? 'question-answer' : undefined,
      summary: answers.length
        ? ''
        : plural(rows.length, { one: '# question', other: '# questions' }),
      blocks,
    },
  };
}
