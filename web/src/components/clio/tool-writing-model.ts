import type { ToolInvocation, ToolWritingField } from '@clio/core/v3';
import { languageForPath, resolveCodeLanguage, type CodeLanguage } from '@clio/view-kit/react/code-language';
import { TOOL_MAIN_ARGUMENTS } from './tool-operation-contract';
import { isCommandTool, isRunPythonTool } from '@/lib/tool-names';
import { plural } from '@lingui/core/macro';

const PLAIN = 'text' as CodeLanguage;

/** Whether a text has no language to colour: `languageForPath` says `text`, which is none. */
export const isPlain = (language: string): boolean => language === PLAIN;

/** A call shorter than this is on the row before it could be read; it opens no preview. */
const PREVIEW_LINES = 4;
const PREVIEW_CHARACTERS = 240;

/** The arguments that hold a tool's main content, as the operation contract declares them. */
export function mainArguments(name: string): readonly string[] {
  return TOOL_MAIN_ARGUMENTS[name] ?? [];
}

/**
 * What to show of a call that is being written: its main content, once that has begun. A tool
 * without a declaration shows the argument being written now, under its own name.
 */
export function writtenField(tool: ToolInvocation): ToolWritingField | undefined {
  const fields = tool.writing?.fields ?? [];
  const main = mainArguments(tool.name);
  return main.length
    ? fields.findLast((field) => main.includes(field.path[0]!))
    : fields.findLast((field) => field.length > 0 && !field.path[0]!.startsWith('_'));
}

/** Whether what is written is worth a window of its own under the row. */
export function showsWritingPreview(tool: ToolInvocation | undefined): boolean {
  const field = tool?.writing && writtenField(tool);
  if (!field) return false;
  return (
    field.path.length > 1 || field.lines >= PREVIEW_LINES || field.length >= PREVIEW_CHARACTERS
  );
}

/** The language of an argument's text: of the file it is, or of what the tool runs. */
export function argumentLanguage(
  tool: ToolInvocation,
  path: readonly string[],
  input: Record<string, unknown>,
): CodeLanguage {
  if (path.length > 1) return languageForPath(path.at(-1)!);
  if (isRunPythonTool(tool.name)) return resolveCodeLanguage('python') ?? PLAIN;
  if (isCommandTool(tool.name))
    return resolveCodeLanguage(/\bpowershell\b/iu.test(tool.title ?? '') ? 'powershell' : 'bash')!;
  const named = [input.language, input.path, input.file_path, input.name].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  if (named === undefined) return PLAIN;
  return named === input.language ? (resolveCodeLanguage(named) ?? PLAIN) : languageForPath(named);
}

/**
 * JSON that is still being written, one item to a line, as the finished argument is shown.
 * Its text is kept: only space between its items is added.
 */
export function indentPartialJson(source: string): string {
  let out = '';
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (quoted) {
      out += char;
      if (char === '\\') out += source[(index += 1)] ?? '';
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
      out += char;
    } else if (/\s/u.test(char)) {
      continue;
    } else if (char === '{' || char === '[') {
      const next = source.slice(index + 1).trimStart()[0];
      if (next === '}' || next === ']') {
        out += char + next;
        index = source.indexOf(next, index);
      } else out += `${char}\n${'  '.repeat((depth += 1))}`;
    } else if (char === '}' || char === ']') {
      depth = Math.max(0, depth - 1);
      out += `\n${'  '.repeat(depth)}${char}`;
    } else out += char === ',' ? `,\n${'  '.repeat(depth)}` : char === ':' ? ': ' : char;
  }
  return out;
}

/** How much of a text there is, in words. */
export function writtenExtent(field: ToolWritingField, lines: number): string {
  return lines > 1
    ? plural(lines, { one: '# line', other: '# lines' })
    : plural(field.length, { one: '# character', other: '# characters' });
}

/** How far the writing is, in words, for a row whose preview is closed. */
export function writingExtent(tool: ToolInvocation): string | undefined {
  const field = writtenField(tool);
  return field && field.length > 0 ? writtenExtent(field, field.lines) : undefined;
}
