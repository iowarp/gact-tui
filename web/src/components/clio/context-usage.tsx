import type { ContextSnapshot, Message, UsageSnapshot } from '@clio/core/v3';
import { ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { contextComposition, contextPercent, contextTokens } from './context-composition-model';
import { SessionUsageReadout } from './session-usage-readout';
import { formatClockTime } from '@/lib/locale-format';
import { t, ph } from '@lingui/core/macro';

const COLORS: Record<string, string> = {
  system: 'bg-category-1',
  tools: 'bg-chart-2',
  skills: 'bg-category-2',
  offerable: 'bg-category-7',
  messages: 'bg-category-10',
  results: 'bg-category-11',
  reasoning: 'bg-category-9',
};
const GRID = 'grid grid-cols-[minmax(0,1fr)_3.5rem_3rem] items-center gap-2';

/** The thin multicolour bar: each section's share of the model's window. */
export function ContextCompositionBar({
  context,
  messages = [],
  className,
}: {
  context?: ContextSnapshot;
  messages?: readonly Message[];
  className?: string;
}) {
  const { used, limit, sections } = contextComposition(context, messages);
  if (!limit) return null;
  const scale = Math.max(limit, used, context?.prompt_breakdown?.tokens_estimated ?? 0);
  return (
    <div
      role="img"
      aria-label={t`Context token composition: ${ph({ percent: contextPercent(used, limit) })} of the window used`}
      className={cn('flex h-1 overflow-hidden rounded-full bg-muted', className)}
    >
      {sections.map((section) => (
        <span
          key={section.id}
          className={cn('h-full', COLORS[section.id] ?? 'bg-category-4')}
          style={{
            width: `${Math.max(0, Math.min(100, (section.tokens_estimated / scale) * 100))}%`,
          }}
        />
      ))}
    </div>
  );
}

/** Shared measured usage and expandable contributors for the rail and full context view. */
/** "Estimated usage for the last request at 14:02". */
function usageNote(estimated: boolean, recordedAt: string | null | undefined): string {
  if (recordedAt) {
    const time = formatClockTime(recordedAt);
    return estimated
      ? t`Estimated usage for the last request at ${time}`
      : t`Provider-reported usage for the last request at ${time}`;
  }
  return estimated
    ? t`Estimated usage for the last request`
    : t`Provider-reported usage for the last request`;
}

export function ContextUsage({
  context,
  messages = [],
  compact = false,
  bare = false,
}: {
  context?: ContextSnapshot;
  messages?: readonly Message[];
  compact?: boolean;
  /** The caller already shows the used total and the bar (the conversation rail). */
  bare?: boolean;
}) {
  const { used, limit, sections, reserve, free, estimated } = contextComposition(context, messages);
  const cacheRead = context?.cache_read_tokens ?? 0;
  return (
    <section
      aria-label={t`Context usage`}
      className={cn('min-w-0', !compact && 'rounded-xl border p-3')}
    >
      {!compact ? <h3 className="mb-3 text-sm font-semibold">{t`Context`}</h3> : null}
      {bare ? null : (
        <>
          <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
            <strong className="font-medium">
              {limit
                ? t`${ph({ percent: Math.round((used / limit) * 100) })}% used`
                : t`${ph({ tokens: contextTokens(used) })} tokens`}
            </strong>
            <span className="text-xs text-muted-foreground">
              {contextTokens(used)} / {limit ? contextTokens(limit) : t`Limit unknown`}
            </span>
          </div>
          <ContextCompositionBar context={context} messages={messages} className="my-2 h-1.5" />
        </>
      )}
      <p className="mb-2 text-caption leading-4 text-muted-foreground">
        {usageNote(estimated, context?.usage_recorded_at)}
      </p>
      <div aria-label={t`Context sections`} className="grid gap-0.5 text-xs tabular-nums">
        {sections.map((section) => (
          <details key={section.id} className="group" open={undefined}>
            <summary
              tabIndex={section.items.length ? 0 : -1}
              aria-disabled={!section.items.length}
              onClick={(event) => {
                if (!section.items.length) event.preventDefault();
              }}
              className={cn(
                GRID,
                'min-h-7 list-none rounded py-1 [&::-webkit-details-marker]:hidden',
                section.items.length ? 'cursor-pointer hover:bg-muted/50' : 'pointer-events-none',
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 shrink-0 rounded-sm',
                    COLORS[section.id] ?? 'bg-category-4',
                  )}
                />
                {/* On a narrow sheet the name wraps rather than lose to the numbers. */}
                <span className="min-w-0 break-words">{section.label}</span>
                {section.items.length ? (
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 text-muted-foreground group-open:rotate-90"
                  />
                ) : null}
              </span>
              <span className="text-right text-muted-foreground">
                {context?.prompt_breakdown ? '≈' : ''}
                {contextTokens(section.tokens_estimated)}
              </span>
              <span className="text-right">{contextPercent(section.tokens_estimated, limit)}</span>
            </summary>
            {section.items.length ? (
              <ul
                aria-label={t`${ph({ label: section.label })} details`}
                className="mb-2 ml-4 border-l pl-3 text-muted-foreground"
              >
                <Contributors items={section.items} />
              </ul>
            ) : null}
          </details>
        ))}
        {limit ? (
          <>
            <div className={cn(GRID, 'mt-1 border-t pt-2 text-muted-foreground')}>
              <span className="truncate">{t`Compaction buffer`}</span>
              <span className="text-right">{contextTokens(reserve)}</span>
              <span className="text-right">{contextPercent(reserve, limit)}</span>
            </div>
            <div className={cn(GRID, 'py-1 text-muted-foreground')}>
              <span className="truncate">{t`Free space`}</span>
              <span className="text-right">{contextTokens(free)}</span>
              <span className="text-right">{contextPercent(free, limit)}</span>
            </div>
          </>
        ) : null}
      </div>
      {!context?.prompt_breakdown && !compact ? (
        <p className="mt-2 text-caption text-muted-foreground">{t`No section data yet.`}</p>
      ) : null}
      {context?.cache_tokens_measured && used ? (
        <p className="mt-2 text-caption text-muted-foreground">
          {context.cache_write_tokens
            ? t`Prompt cache: ${ph({ reused: contextTokens(cacheRead) })} reused (${ph({ percent: contextPercent(Math.min(cacheRead, used), used) })} of the prompt), ${ph({ written: contextTokens(context.cache_write_tokens) })} written`
            : t`Prompt cache: ${ph({ reused: contextTokens(cacheRead) })} reused (${ph({ percent: contextPercent(Math.min(cacheRead, used), used) })} of the prompt)`}
        </p>
      ) : null}
    </section>
  );
}

function Contributors({ items }: { items: Array<{ label: string; tokens_estimated: number }> }) {
  const [shown, setShown] = useState(8);
  return (
    <>
      {items.slice(0, shown).map((item, index) => (
        <li key={index} className="flex items-baseline justify-between gap-3 py-1">
          <span className="min-w-0 break-words">{item.label}</span>
          <span className="shrink-0">≈{contextTokens(item.tokens_estimated)}</span>
        </li>
      ))}
      {items.length > shown ? (
        <li>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-0 text-xs"
            onClick={() => setShown(shown + 8)}
          >
            {t`Show more (${ph({ hidden: items.length - shown })})`}
          </Button>
        </li>
      ) : null}
    </>
  );
}

/** Shared compact context breakdown and spend readout for Agent rail and Code popover. */
export function SessionContextSummary({
  sessionId,
  context,
  messages,
  usage,
  bare,
  emptyMessage,
}: {
  sessionId?: string;
  context?: ContextSnapshot;
  messages?: readonly Message[];
  usage?: UsageSnapshot;
  bare?: boolean;
  emptyMessage?: string;
}) {
  return (
    <>
      {context || !emptyMessage ? (
        <ContextUsage bare={bare} compact context={context} messages={messages} />
      ) : (
        <p className="text-muted-foreground">{emptyMessage}</p>
      )}
      <SessionUsageReadout sessionId={sessionId} usage={usage} />
    </>
  );
}
