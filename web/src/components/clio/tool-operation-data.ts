import type { SubagentRun, ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { asRecord, toolResultRecord } from './tool-result-shared';
import { select, t as tx } from '@lingui/core/macro';

export interface OperationContext {
  subagents?: Record<string, SubagentRun>;
  resources?: Record<string, { name?: string; filename?: string }>;
  /** The call that started a background task, named as its row reads ("relay_run: lammps"). */
  taskName?: (handle: string) => string | undefined;
  /** The declared agent id for a spawned background task handle. */
  taskAgent?: (handle: string) => string | undefined;
}
export interface OperationTask {
  key: string;
  subject: ToolPresentationBlock;
  agent?: string;
  model?: string;
  assignment?: string;
  handle?: string;
  value?: unknown;
  blocks?: ToolPresentationBlock[];
  error?: string;
  page?: Record<string, unknown>;
  /** The recorded task status of a returned result (said in words on its tab). */
  status?: string;
}

/** Unwrap declared tool arguments without changing the exact stored input. */
export function operationInput(tool: ToolInvocation): Record<string, unknown> {
  const input = asRecord(tool.input);
  return asRecord(input?.kwargs) ?? input ?? {};
}

export function operationStrings(value: unknown): string[] {
  return typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : [];
}

/**
 * A run_python / run_code subject that only repeats a line of the script's own source
 * (possibly cut with an ellipsis), rather than a name the call or its producer gave it.
 */
export function isRawCodeSubject(
  name: string,
  input: Record<string, unknown>,
  subject: ToolPresentationBlock | undefined,
): boolean {
  if (name !== 'run_python' && name !== 'run_code') return false;
  const shown = (subject?.label || subject?.text)
    ?.trim()
    .replace(/(?:…|\.\.\.)$/u, '')
    .trimEnd();
  if (!shown) return false;
  return [input.code, input.script]
    .flatMap((source) => (typeof source === 'string' ? source.split(/\r?\n/u) : []))
    .some((line) => line.trim().startsWith(shown));
}

/** Words a producer uses for any task; they name nothing on their own ("Check run"). */
const GENERIC_SUBJECT =
  /^(CLIO|Subagent|Session|Tasks?|Runs?|Jobs?|Flows?|Search|Query|Forecast)$/iu;
/** Whether a producer's subject is only a word for any task, not its name. */
export const isGenericSubject = (value?: string): boolean =>
  Boolean(value && GENERIC_SUBJECT.test(value.trim()));
const specificName = (value?: string) =>
  value && !GENERIC_SUBJECT.test(value) ? value : undefined;

/** Internal opaque handles that should never appear raw in user-facing copy (#70). */
const RAW_HANDLE_ID = /^(task|op|run|job|flow|sess)_[a-z0-9_-]+$/iu;

export function isRawHandleId(value: string): boolean {
  return RAW_HANDLE_ID.test(value.trim());
}

/** Resolve only exact recorded task/session identities, never answer prose. */
export function operationSubject(
  handle: string,
  context: OperationContext,
  declared?: ToolPresentationBlock,
  label?: string,
): ToolPresentationBlock {
  const child =
    context.subagents?.[handle] ??
    Object.values(context.subagents ?? {}).find(
      (row) => row.id === handle || row.child_session_id === handle,
    );
  const named =
    specificName(label) ||
    child?.title ||
    specificName(declared?.title) ||
    specificName(declared?.label) ||
    context.taskName?.(handle) ||
    (declared?.text !== handle ? specificName(declared?.text) : undefined);
  const fallbackLabel = RAW_HANDLE_ID.test(handle) ? tx`Background task` : handle;
  return {
    id: `operation-${handle}`,
    type: child?.child_session_id || declared?.uri ? 'link' : 'text',
    target: declared?.target ?? (child?.child_session_id ? 'session' : undefined),
    uri: child?.child_session_id ?? declared?.uri,
    label: named || fallbackLabel,
    text: named || fallbackLabel,
  };
}

/** Unwrap a known answer envelope, not arbitrary JSON-looking document strings. */
export function operationAnswer(value: unknown, depth = 0): unknown {
  if (depth > 5) return value;
  const row = asRecord(value);
  if (!row || row.truncated === true) return value;
  if (Object.hasOwn(row, 'answer')) return row.answer;
  if (Object.hasOwn(row, 'output')) return row.output;
  if (Object.hasOwn(row, 'result')) return operationAnswer(row.result, depth + 1);
  if (Object.hasOwn(row, 'structuredContent'))
    return operationAnswer(row.structuredContent, depth + 1);
  if (Object.hasOwn(row, 'structured_content'))
    return operationAnswer(row.structured_content, depth + 1);
  return value;
}

/** Tasks a wait returned before they finished, with the state each task recorded then. */
function waitUnfinished(result: Record<string, unknown>): { handle: string; status?: string }[] {
  if (Array.isArray(result.unfinished))
    return result.unfinished.flatMap((value) => {
      const row = asRecord(value);
      if (typeof row?.handle !== 'string') return [];
      const status = typeof row.status === 'string' ? row.status : undefined;
      return [{ handle: row.handle, status }];
    });
  // Receipts recorded before the rename listed handles alone, with no recorded state.
  return operationStrings(result.pending).map((handle) => ({ handle }));
}

/** Retained wait receipts describe the result at that call, not the child's current work. */
export function operationWaitTasks(
  tool: ToolInvocation,
  context: OperationContext,
):
  | {
      tasks: OperationTask[];
      pending: string[];
      running: number;
      queued: number;
      waiting: number;
      paused: number;
      attention: number;
      failed: number;
      unavailable: number;
    }
  | undefined {
  const result = toolResultRecord(tool.output);
  if (!result || result.truncated === true) return undefined;
  const values = Array.isArray(result.outcomes)
    ? result.outcomes
    : Array.isArray(result.results)
      ? result.results
      : undefined;
  if (!values) return undefined;
  const records = values.map(asRecord).filter((row) => row !== undefined);
  const attention = records.filter((row) => row.status === 'task_state_uncertain').length;
  const unfinished = waitUnfinished(result).filter(
    ({ handle }) =>
      !records.some((row) => row.handle === handle && row.status === 'task_state_uncertain'),
  );
  const pending = waitUnfinished(result).map(({ handle }) => handle);
  const counted = (states: string[]) =>
    unfinished.filter(({ status }) => status !== undefined && states.includes(status)).length;
  const queued = counted(['accepted', 'queued']);
  const waiting = counted(['input_required']);
  const paused = counted(['paused']);
  const running = unfinished.length - queued - waiting - paused;
  const failed = records.filter((row) =>
    ['failed', 'error', 'denied', 'cancelled', 'interrupted'].includes(String(row.status)),
  ).length;
  let unavailable = 0;
  const tasks: OperationTask[] = [];
  const source = [...values, ...(Array.isArray(result.errors) ? result.errors : [])];
  for (const [index, value] of source.entries()) {
    const row = asRecord(value);
    if (!row) continue;
    const handle =
      typeof row.handle === 'string'
        ? row.handle
        : typeof row.task_id === 'string'
          ? row.task_id
          : typeof row.error === 'string'
            ? `collection-error-${index}`
            : '';
    if (
      !handle ||
      pending.includes(handle) ||
      row.pending === true ||
      row.status === 'task_state_uncertain'
    )
      continue;
    const block = tool.presentation?.blocks.find(
      (b) => b.uri === handle || b.uri === row.session_id,
    );
    const key = handle;
    if (tasks.some((t) => t.key === key)) continue;
    const label =
      typeof row.name === 'string'
        ? row.name
        : typeof row.title === 'string'
          ? row.title
          : handle.startsWith('collection-error-')
            ? tx`Collection error`
            : undefined;
    const page = row.fragments_require_concatenation === true ? row : undefined;
    const returned = Object.hasOwn(row, 'result')
      ? row.result
      : Object.hasOwn(row, 'output')
        ? row.output
        : row.answer;
    const incomplete = !page && asRecord(returned)?.truncated === true;
    const answer = page || incomplete ? undefined : operationAnswer(returned);
    const error =
      typeof row.error === 'string'
        ? row.error
        : incomplete
          ? tx`The complete returned result was not retained with this call.`
          : ['failed', 'error', 'denied', 'cancelled', 'interrupted'].includes(String(row.status))
            ? typeof row.error_reason === 'string'
              ? row.error_reason
              : select(String(row.status), {
                  failed: 'Task failed',
                  error: 'Task error',
                  denied: 'Task denied',
                  cancelled: 'Task cancelled',
                  other: 'Task interrupted',
                })
            : undefined;
    const blocks = tool.presentation?.blocks.filter(
      (b) => b.content_ref && (b.id.includes(handle) || b.label?.startsWith(handle)),
    );
    if (answer === undefined && !error && !blocks?.length && !page) continue;
    if (typeof row.error === 'string') unavailable++;
    // The producer's per-child report block names the task and the model it ran on.
    const report = tool.presentation?.blocks.find(
      (b) =>
        b.id.startsWith('wait-task-') && (b.label === handle || b.label?.startsWith(`${handle}:`)),
    );
    const child =
      context.subagents?.[handle] ??
      Object.values(context.subagents ?? {}).find(
        (sub) =>
          sub.id === handle ||
          sub.child_session_id === handle ||
          (typeof row.session_id === 'string' && sub.child_session_id === row.session_id),
      );
    const agent =
      (typeof row.agent === 'string' && row.agent.trim() ? row.agent.trim() : undefined) ??
      (typeof row.agent_id === 'string' && row.agent_id.trim() ? row.agent_id.trim() : undefined) ??
      child?.agent_id ??
      context.taskAgent?.(handle);
    tasks.push({
      key,
      subject: operationSubject(
        handle,
        context,
        block,
        label ?? (report?.title !== handle ? report?.title : undefined),
      ),
      agent,
      model: report?.model ?? child?.model_choice?.ran.model_id,
      status: typeof row.status === 'string' ? row.status : undefined,
      value: answer,
      error,
      blocks,
      page,
    });
  }
  return { tasks, pending, running, queued, waiting, paused, attention, failed, unavailable };
}

/** Complete results only; capped previews remain represented by their declared content reference. */
export function operationOutput(tool: ToolInvocation): unknown {
  const outer = asRecord(tool.output);
  const page = asRecord(outer?.structuredContent) ?? asRecord(outer?.structured_content) ?? outer;
  if (page?.fragments_require_concatenation === true) return page;
  const row = toolResultRecord(tool.output);
  return row ?? tool.output;
}
