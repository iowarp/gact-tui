import type { ToolInvocation } from '@clio/core/v3';
import { operationInput } from './tool-operation-data';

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
