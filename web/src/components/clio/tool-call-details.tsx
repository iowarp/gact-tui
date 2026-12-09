import type { ToolInvocation } from '@clio/core/v3';
import { BoundedResult } from './bounded-result';
import { operationInput } from './tool-operation-data';
import { t } from '@lingui/core/macro';

/** Primary multi-line call fields rendered directly as code/text rather than escaped JSON. */
const PRIMARY_TEXT_KEYS = ['code', 'script', 'command', 'content', 'prompt', 'message', 'query'];
const LANGUAGE_KEYS = ['language', 'lang'];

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
 * Shows primary script/command/code/message bodies directly as code, pulls
 * `language` into a caption rather than mixing it into the script, and renders
 * any remaining arguments as separate key-value rows.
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

  const languageEntry = primaryEntry
    ? restEntries.find(
        ([key, value]) =>
          LANGUAGE_KEYS.includes(key) && typeof value === 'string' && value.trim().length > 0,
      )
    : undefined;
  const languageLabel = languageEntry ? String(languageEntry[1]).trim() : undefined;
  const extraEntries = languageEntry
    ? restEntries.filter(([key]) => key !== languageEntry[0])
    : restEntries;

  const primaryText = primaryEntry
    ? String(primaryEntry[1])
    : extraEntries.map(([key, value]) => `${key}: ${formatArgumentValue(value)}`).join('\n');

  const pre = (
    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90">
      {primaryText}
    </pre>
  );

  return (
    <div className="min-w-0 space-y-1.5" data-slot="tool-call-arguments">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t`Called with`}</p>
        {languageLabel ? (
          <span
            className="font-mono text-[11px] text-muted-foreground"
            data-slot="tool-call-language"
          >
            {languageLabel}
          </span>
        ) : null}
      </div>
      <BoundedResult lines={5} title={t`Call arguments`} separateViewer fullContent={pre}>
        {pre}
      </BoundedResult>
      {primaryEntry && extraEntries.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
          {extraEntries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="font-mono text-muted-foreground">{key}</dt>
              <dd className="min-w-0 break-words font-mono text-foreground/85">
                {formatArgumentValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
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
