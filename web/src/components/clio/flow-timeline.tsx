import { useMemo } from 'react';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { formatDuration } from '@clio/view-kit/react/format';
import { cn } from '@clio/view-kit/react/cn';
import { flowStepSubtext, type FlowTone } from './flow-run-presentation';
import { ph, t } from '@lingui/core/macro';

interface TimelineBarRow {
  key: string;
  label: string;
  tone: FlowTone;
  statusLabel: string;
  muted?: boolean;
  subtext?: string;
  chosen?: boolean;
  startMs: number;
  endMs: number;
  durationMs?: number;
}

const TONE_BAR_CLASS: Record<FlowTone, string> = {
  done: 'bg-status-supported-foreground/75',
  partial: 'bg-warning-foreground/75',
  blocked: 'bg-warning-foreground/85',
  running: 'bg-status-running-foreground/80',
  waiting: 'bg-muted-foreground/35',
  proposed: 'bg-warning-foreground/65',
  failed: 'bg-status-refuted-foreground/80',
  cancelled: 'bg-muted-foreground/45',
  unknown: 'bg-muted-foreground/30',
};

const TONE_TEXT_CLASS: Record<FlowTone, string> = {
  done: 'text-status-supported-foreground',
  partial: 'text-warning-foreground',
  blocked: 'text-warning-foreground',
  running: 'text-status-running-foreground',
  waiting: 'text-muted-foreground',
  proposed: 'text-warning-foreground',
  failed: 'text-status-refuted-foreground',
  cancelled: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
};

/**
 * Compact 2-zone waterfall timeline driven directly by `FlowPresentation`
 * (`steps`/`members` + `times` + `elapsed`) with zero per-step transcript fetches.
 * Clicking any row selects that step inside `<FlowDetailBand>`.
 */
export function FlowTimeline({
  presentation,
  selected,
  openInPanel,
  onSelect,
  className,
}: {
  presentation: FlowPresentation;
  selected?: string;
  openInPanel?: string;
  onSelect: (key: string) => void;
  className?: string;
}) {
  const { steps, members, elapsed, times, runElapsed } = presentation;

  const { rows, totalSpanMs } = useMemo(() => {
    const rawItems = steps.length
      ? steps.map((step) => ({
          key: step.id,
          label: step.label ?? step.id,
          handle: step.handle,
          tone: step.status.tone,
          statusLabel: step.status.label,
          muted: step.muted,
          subtext: flowStepSubtext(step),
          chosen: false,
          durationMs: elapsed.get(step.id),
        }))
      : members.map((member) => ({
          key: member.key,
          label: member.perspective?.trim() || member.label,
          handle: member.handle,
          tone: member.status.tone,
          statusLabel: member.status.label,
          muted: false,
          subtext: undefined as string | undefined,
          chosen: member.chosen,
          durationMs: elapsed.get(member.key),
        }));

    if (rawItems.length === 0) {
      return { rows: [] as TimelineBarRow[], totalSpanMs: 0 };
    }

    let minStart = Number.POSITIVE_INFINITY;
    let maxEnd = 0;

    for (const item of rawItems) {
      const timing = item.handle ? times.get(item.handle) : undefined;
      if (timing) {
        if (timing.startedAt < minStart) minStart = timing.startedAt;
        const end =
          timing.settledAt ??
          (item.durationMs !== undefined ? timing.startedAt + item.durationMs : timing.startedAt);
        if (end > maxEnd) maxEnd = end;
      }
    }

    const hasRealTimes = Number.isFinite(minStart) && maxEnd > minStart;
    const span = hasRealTimes
      ? Math.max(maxEnd - minStart, runElapsed ?? 0, 1)
      : Math.max(
          rawItems.reduce((sum, item) => sum + Math.max(item.durationMs ?? 1000, 1000), 0),
          1,
        );

    let cursor = 0;
    const built: TimelineBarRow[] = [];
    for (const item of rawItems) {
      const timing = item.handle ? times.get(item.handle) : undefined;
      if (hasRealTimes && timing) {
        const startMs = Math.max(0, timing.startedAt - minStart);
        const endMs = Math.max(
          startMs,
          (timing.settledAt ??
            (item.durationMs !== undefined
              ? timing.startedAt + item.durationMs
              : timing.startedAt)) - minStart,
        );
        built.push({
          key: item.key,
          label: item.label,
          tone: item.tone,
          statusLabel: item.statusLabel,
          ...(item.muted ? { muted: true } : {}),
          ...(item.subtext ? { subtext: item.subtext } : {}),
          chosen: item.chosen,
          startMs,
          endMs,
          durationMs: item.durationMs ?? Math.max(0, endMs - startMs),
        });
        continue;
      }

      const dur = item.durationMs ?? 1000;
      const startMs = cursor;
      const endMs = cursor + dur;
      cursor = endMs;
      built.push({
        key: item.key,
        label: item.label,
        tone: item.tone,
        statusLabel: item.statusLabel,
        ...(item.muted ? { muted: true } : {}),
        ...(item.subtext ? { subtext: item.subtext } : {}),
        chosen: item.chosen,
        startMs,
        endMs,
        durationMs: item.durationMs,
      });
    }

    return { rows: built, totalSpanMs: span };
  }, [steps, members, elapsed, times, runElapsed]);

  if (rows.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-muted-foreground">
        {t`No step timing is recorded for this run yet.`}
      </p>
    );
  }

  return (
    <div
      className={cn(
        'grid min-w-0 gap-1 rounded-lg border border-border/70 bg-background/60 p-2.5',
        className,
      )}
      data-slot="flow-timeline"
    >
      <div className="grid min-w-0 gap-1" role="list">
        {rows.map((row) => {
          const isSelected = selected === row.key;
          const isOpenInPanel = openInPanel === row.key;
          const leftPct = totalSpanMs > 0 ? Math.min(96, (row.startMs / totalSpanMs) * 100) : 0;
          const rawWidthPct =
            totalSpanMs > 0 ? ((row.endMs - row.startMs) / totalSpanMs) * 100 : 100;
          const widthPct = Math.max(2, Math.min(100 - leftPct, rawWidthPct));

          return (
            <button
              aria-pressed={isSelected}
              className={cn(
                'grid min-w-0 cursor-pointer grid-cols-[minmax(7rem,12rem)_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring',
                row.muted && 'opacity-75',
                isSelected && 'bg-accent/70 ring-1 ring-primary/50',
                !isSelected && isOpenInPanel && 'bg-primary/5 ring-1 ring-dashed ring-primary/40',
              )}
              key={row.key}
              onClick={() => onSelect(row.key)}
              type="button"
            >
              <span className="grid min-w-0 gap-0.5">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      'min-w-0 truncate font-medium',
                      row.muted ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {row.label}
                  </span>
                  {row.chosen ? (
                    <span className="shrink-0 rounded bg-primary/10 px-1 py-0 text-[10px] font-medium text-primary">
                      {t`Chosen`}
                    </span>
                  ) : null}
                  {row.tone !== 'done' ? (
                    <span
                      className={cn(
                        'shrink-0 text-[11px]',
                        row.muted ? 'text-muted-foreground' : TONE_TEXT_CLASS[row.tone],
                      )}
                    >
                      {row.statusLabel}
                    </span>
                  ) : null}
                </span>
                {row.subtext ? (
                  <span className="min-w-0 truncate text-[10px] text-muted-foreground">
                    {row.subtext}
                  </span>
                ) : null}
              </span>

              <span
                aria-hidden="true"
                className="relative h-2.5 min-w-0 overflow-hidden rounded-full bg-muted/60"
              >
                <span
                  className={cn(
                    'absolute inset-y-0 rounded-full transition-all',
                    row.muted ? 'bg-muted-foreground/35' : TONE_BAR_CLASS[row.tone],
                  )}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </span>

              <span className="min-w-[3.25rem] shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                {row.durationMs !== undefined ? formatDuration(row.durationMs, 'short') : '—'}
              </span>
            </button>
          );
        })}
      </div>

      {totalSpanMs > 0 ? (
        <div
          aria-hidden="true"
          className="mt-1 grid grid-cols-[minmax(7rem,12rem)_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-border/50 pt-1.5 text-[10px] tabular-nums text-muted-foreground"
        >
          <span>{t`Step`}</span>
          <div className="flex items-center justify-between">
            <span>{t`0s`}</span>
            <span>{formatDuration(Math.round(totalSpanMs / 2), 'short')}</span>
            <span>{formatDuration(totalSpanMs, 'short')}</span>
          </div>
          <span className="min-w-[3.25rem] text-right">
            {t`Total ${ph({ total: formatDuration(runElapsed ?? totalSpanMs, 'short') })}`}
          </span>
        </div>
      ) : null}
    </div>
  );
}
