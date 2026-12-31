import { z } from 'zod';
import type { ToolInvocation } from './domain.js';

/**
 * What the model has written so far of one argument, or of one member of it (a file of
 * `files`). `form` says how to read it: `text` as it is, `json` as the JSON it was written in.
 */
export interface ToolWritingField {
  path: string[];
  form: 'text' | 'json';
  text: string;
  /** Characters (code points) of the argument before `text`: more than 0 when some were missed. */
  start: number;
  /** Characters (code points) of the argument so far. */
  length: number;
  lines: number;
  done: boolean;
}

/**
 * A call whose arguments are being written (`tool.input.delta`). Live only: it is on no record,
 * and the call's own row, which has the same id, takes its place when the call starts.
 */
export interface ToolWriting {
  /** `written`: finished, and not started yet. `stopped`: the call did not run. */
  state: 'writing' | 'written' | 'stopped';
  started_at: string;
  elapsed_ms: number;
  reason?: string;
  fields: ToolWritingField[];
}

export const toolInputDeltaSchema = z.object({
  call_id: z.string().min(1),
  block_id: z.string().min(1),
  message_id: z.string().min(1),
  agent_id: z.string().optional(),
  tool: z.string(),
  title: z.string().optional(),
  state: z.enum(['writing', 'written', 'stopped', 'dropped']),
  reason: z.string().optional(),
  started_at: z.string(),
  elapsed_ms: z.number().nonnegative(),
  fields: z.array(
    z.object({
      path: z.array(z.string()).min(1),
      form: z.enum(['text', 'json']),
      offset: z.number().int().nonnegative(),
      text: z.string(),
      lines: z.number().int().nonnegative(),
      done: z.boolean(),
    }),
  ),
});
export type ToolInputDelta = z.infer<typeof toolInputDeltaSchema>;

/** The longest argument that is also read as an input of the row (its path, its name). */
const SHORT = 400;

function written(
  previous: ToolWritingField | undefined,
  row: ToolInputDelta['fields'][number],
): ToolWritingField {
  const { offset, ...rest } = row;
  const added = Array.from(row.text).length;
  const length = offset + added;
  if (!previous || offset <= previous.start) return { ...rest, start: offset, length };
  if (offset === previous.length)
    return { ...rest, text: previous.text + row.text, start: previous.start, length };
  // Pieces were missed: what follows is shown, and `start` says that lines before it are not.
  if (offset > previous.length) return { ...rest, start: offset, length };
  const kept = Array.from(previous.text)
    .slice(0, offset - previous.start)
    .join('');
  return { ...rest, text: kept + row.text, start: previous.start, length };
}

/** The call as it is after `delta`; it reads as a running call whose input is not finished. */
export function writeToolInput(
  previous: ToolInvocation | undefined,
  delta: ToolInputDelta,
  sessionId: string,
): ToolInvocation {
  const fields = [...(previous?.writing?.fields ?? [])];
  for (const row of delta.fields) {
    const key = JSON.stringify(row.path);
    const index = fields.findIndex((field) => JSON.stringify(field.path) === key);
    const next = written(fields[index], row);
    if (index < 0) fields.push(next);
    else fields[index] = next;
  }
  const input = Object.fromEntries(
    fields
      .filter((field) => field.done && field.path.length === 1 && field.length <= SHORT)
      .filter((field) => field.form === 'text')
      .map((field) => [field.path[0]!, field.text]),
  );
  const stopped = delta.state === 'stopped';
  return {
    id: delta.call_id,
    session_id: sessionId,
    name: delta.tool,
    title: delta.title || undefined,
    state: stopped ? 'cancelled' : 'running',
    started_at: delta.started_at,
    ...(stopped ? { duration_ms: delta.elapsed_ms } : {}),
    input,
    writing: {
      state: delta.state === 'dropped' ? 'stopped' : delta.state,
      started_at: delta.started_at,
      elapsed_ms: delta.elapsed_ms,
      reason: delta.reason,
      fields,
    },
  };
}
