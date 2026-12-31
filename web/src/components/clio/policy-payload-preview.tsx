import { CodeIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { t } from '@lingui/core/macro';
import { Tag } from './primitives/tag';

interface PolicyPayloadPreviewProps {
  title: string;
  payload: Record<string, unknown> | null | undefined;
}

function humanFieldLabel(key: string): string {
  const map: Record<string, string> = {
    schema_version: t`Format version`,
    event_id: t`Event ID`,
    event_type: t`Event type`,
    status: t`Status`,
    summary: t`Summary`,
    title: t`Title`,
    notes: t`Notes`,
    session_id: t`Session`,
    workspace_id: t`Workspace`,
    turn_id: t`Turn`,
    trace_id: t`Trace`,
    span_id: t`Step ID`,
    parent_span_id: t`Parent step`,
    actor: t`Actor`,
    tool_name: t`Tool`,
    model_provider: t`Model provider`,
    provider: t`Model provider`,
    model: t`Model`,
    tokens_in: t`Input tokens`,
    input_tokens: t`Input tokens`,
    tokens_out: t`Output tokens`,
    output_tokens: t`Output tokens`,
    cache_read_tokens: t`Cache read tokens`,
    cache_write_tokens: t`Cache write tokens`,
    latency_ms: t`Response time (ms)`,
    duration_ms: t`Response time (ms)`,
    cost_usd: t`Estimated cost`,
    workspace_path: t`Workspace folder`,
    file_path: t`File path`,
    cwd: t`Working folder`,
    contact: t`Contact`,
    email: t`Email`,
    api_key: t`API key`,
    prompt_excerpt: t`Prompt excerpt`,
    user_prompt: t`Prompt`,
    prompt: t`Prompt`,
    assistant_response: t`Reply`,
    response: t`Reply`,
    error_code: t`Error code`,
    error_message: t`Error message`,
    client_version: t`Client`,
    org_unit: t`Department`,
    timestamp: t`Timestamp`,
    created_at: t`Timestamp`,
    tier: t`Privacy level`,
    payload: t`Details`,
  };
  if (map[key]) return map[key];
  const spaced = key.replace(/[._]/gu, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function isRedactedMarker(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed === '[REDACTED]' ||
    /^\[REDACTED[^\]]*\]$/u.test(trimmed) ||
    trimmed.toLowerCase() === 'redacted'
  );
}

function flattenEntries(
  obj: Record<string, unknown>,
  prefix = '',
): Array<{ key: string; label: string; value: unknown }> {
  const rows: Array<{ key: string; label: string; value: unknown }> = [];
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      if (Object.keys(nested).length > 0) {
        rows.push(...flattenEntries(nested, fullKey));
        continue;
      }
    }
    rows.push({ key: fullKey, label: humanFieldLabel(key), value });
  }
  return rows;
}

function formatReadableValue(value: unknown): { text: string; removed: boolean } {
  if (value === null || value === undefined || value === '') {
    return { text: t`Removed`, removed: true };
  }
  if (typeof value === 'boolean') {
    return { text: value ? t`Yes` : t`No`, removed: false };
  }
  if (typeof value === 'number') {
    return { text: String(value), removed: false };
  }
  if (Array.isArray(value)) {
    if (!value.length) return { text: t`None`, removed: false };
    return { text: value.map((item) => String(item)).join(', '), removed: false };
  }
  if (typeof value === 'string') {
    if (isRedactedMarker(value)) {
      return { text: t`Removed`, removed: true };
    }
    if (value.includes('[REDACTED')) {
      return {
        text: value.replace(/\[REDACTED[^\]]*\]/gu, t`[removed]`),
        removed: false,
      };
    }
    return { text: value, removed: false };
  }
  return { text: JSON.stringify(value), removed: false };
}

/**
 * Leads with a plain-language field/value list of what will be sent,
 * keeping the raw JSON one click away.
 */
export function PolicyPayloadPreview({ title, payload }: PolicyPayloadPreviewProps) {
  const [showRaw, setShowRaw] = useState(false);
  const safePayload = payload ?? {};
  const entries = flattenEntries(safePayload);

  return (
    <div className="grid gap-2 rounded-lg border border-border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{title}</span>
        <Button
          className="h-7 cursor-pointer px-2 text-xs"
          onClick={() => setShowRaw((prev) => !prev)}
          size="sm"
          type="button"
          variant="ghost"
        >
          <CodeIcon aria-hidden="true" className="size-3.5" />
          {showRaw ? t`Show readable list` : t`Show raw JSON`}
        </Button>
      </div>

      {showRaw ? (
        <pre className="max-h-52 overflow-auto rounded-md bg-muted/40 p-2.5 font-mono text-xs leading-relaxed text-foreground">
          {JSON.stringify(safePayload, null, 2)}
        </pre>
      ) : entries.length > 0 ? (
        <dl className="grid max-h-52 divide-y divide-border/60 overflow-auto rounded-md border border-border/60 bg-muted/20 text-xs">
          {entries.map((entry) => {
            const formatted = formatReadableValue(entry.value);
            return (
              <div
                className="grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] items-baseline gap-3 px-2.5 py-1.5"
                key={entry.key}
              >
                <dt className="font-medium text-muted-foreground">{entry.label}</dt>
                <dd className="min-w-0 break-words text-foreground">
                  {formatted.removed ? (
                    <Tag tone="chip" width="auto">{t`Removed`}</Tag>
                  ) : (
                    formatted.text
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">{t`No fields will be sent.`}</p>
      )}
    </div>
  );
}
