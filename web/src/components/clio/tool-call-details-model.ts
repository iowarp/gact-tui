import type { ToolInvocation } from '@clio/core/v3';
import { operationInput } from './tool-operation-data';
import { t } from '@lingui/core/macro';

/** Primary multi-line/code call fields rendered as framed code rather than plain key-value rows. */
export const CODE_ARGUMENT_KEYS = ['code', 'script', 'command', 'cmd', 'sql'];

/** Internal or technical schema parameters kept behind (i) Technical details rather than cluttering Called with. */
const TECHNICAL_ARGUMENT_KEYS = new Set([
  'label',
  'timeout_s',
  'timeout',
  'max_output_bytes',
  'access_paths',
  'access_reason',
  'outside_sandbox',
  'return_when',
  'interrupt_on_mail',
]);

function isDefaultOrEmptyArgument(key: string, value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  if (key === 'background' && value === false) return true;
  return false;
}

export function visibleCallArguments(tool: ToolInvocation): Array<[string, unknown]> {
  const input = operationInput(tool);
  return Object.entries(input).filter(
    ([key, value]) =>
      !key.startsWith('_') &&
      !TECHNICAL_ARGUMENT_KEYS.has(key) &&
      !isDefaultOrEmptyArgument(key, value),
  );
}

/** True when ToolCallArguments already renders the command/code block for this invocation. */
export function toolCallShowsCommand(tool: ToolInvocation): boolean {
  return visibleCallArguments(tool).some(
    ([key, value]) =>
      typeof value === 'string' && value.trim().length > 0 && CODE_ARGUMENT_KEYS.includes(key),
  );
}

/** What a person reads for the name of an argument. */
export function argumentLabel(key: string): string {
  const labels: Record<string, string> = {
    cwd: t`Working folder`,
    background: t`Run in background`,
    path: t`File`,
    file_path: t`File`,
    directory: t`Folder`,
    offset: t`Start line`,
    limit: t`Line limit`,
    pattern: t`Pattern`,
    query: t`Query`,
    url: t`URL`,
    content: t`Content`,
    code: t`Code`,
    old_string: t`Text to replace`,
    new_string: t`New text`,
    command: t({ message: 'Command', context: 'the command a tool runs' }),
    components: t`Components`,
    task: t({ message: 'Task', context: 'what a subagent is asked' }),
  };
  return labels[key] ?? key;
}
