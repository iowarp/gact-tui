import type { ToolInvocation } from '@clio/core/v3';
import { BoundedResult } from './bounded-result';
import { operationInput } from './tool-operation-data';
import { t } from '@lingui/core/macro';

/** Primary multi-line call fields rendered directly as text rather than escaped JSON. */
const PRIMARY_TEXT_KEYS = ['code', 'script', 'command', 'content', 'prompt', 'message', 'query'];

function formatArgumentValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function visibleCallArguments(tool: ToolInvocation): Array<[string, unknown]> {
  const input = operationInput(tool);
  return Object.entries(input).filter(
    ([key, value]) => !key.startsWith('_') && value !== undefined,
  );
}

/**
 * Bounded preview of what a tool was called with (few lines + Show more popup).
 * Shows primary script/command/code/message bodies directly and other arguments
 * as readable key-value lines.
 */
export function ToolCallArguments({ tool }: { tool: ToolInvocation }) {
  const entries = visibleCallArguments(tool);
  if (!entries.length) return null;

  const primaryEntry =
    entries.length === 1 && typeof entries[0]![1] === 'string'
      ? entries[0]
      : entries.find(
          ([key, value]) =>
            PRIMARY_TEXT_KEYS.includes(key) && typeof value === 'string' && value.trim().length > 0,
        );
  const restEntries = primaryEntry
    ? entries.filter(([key]) => key !== primaryEntry[0])
    : entries;

  const formatted = [
    ...(primaryEntry ? [String(primaryEntry[1])] : []),
    ...restEntries.map(([key, value]) => `${key}: ${formatArgumentValue(value)}`),
  ].join('\n');

  const pre = (
    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90">
      {formatted}
    </pre>
  );

  return (
    <div className="min-w-0 space-y-1" data-slot="tool-call-arguments">
      <p className="text-xs font-medium text-muted-foreground">{t`Called with`}</p>
      <BoundedResult lines={5} title={t`Call arguments`} separateViewer fullContent={pre}>
        {pre}
      </BoundedResult>
    </div>
  );
}

/** Shown when a tool row expands and has no recorded result content yet. */
export function ToolEmptyResult({ active }: { active: boolean }) {
  return (
    <p className="text-xs text-muted-foreground" data-slot="tool-empty-result">
      {active ? t`Waiting for output…` : t`No output`}
    </p>
  );
}
