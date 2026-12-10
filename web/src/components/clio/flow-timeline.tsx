import type { TranscriptSnapshot } from '@clio/core/v3';
import { AlertTriangleIcon, WrenchIcon } from 'lucide-react';
import { formatTokens } from '@/lib/fleet-usage';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FlowCommNode } from './flow-communication-model';
import {
  formatMemberTokensAndCost,
  resolveMemberOutcome,
  summarizeTranscriptMetrics,
  type MemberOutcome,
} from './flow-member-transcript';
import { ClioStatus } from './status';
import { ph, plural, t } from '@lingui/core/macro';

interface TimelineEntry {
  node: FlowCommNode;
  startMs?: number;
  endMs?: number;
}

function parseMs(iso?: string): number | undefined {
  if (!iso) return undefined;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function outcomeStatusValue(kind: MemberOutcome['kind']): 'failed' | 'running' | 'queued' | 'waiting_user' | 'completed' {
  if (kind === 'failed') return 'failed';
  if (kind === 'blocked' || kind === 'partial') return 'waiting_user';
  if (kind === 'running') return 'running';
  if (kind === 'queued') return 'queued';
  return 'completed';
}

/**
 * Proportional parallel timeline of participants in the flow: shows at a glance
 * which members ran in parallel, how long each took, how many tools they called
 * (and failed), and their token/cost footprint. Clicking any row focuses that
 * member in the Flow Explorer.
 */
export function FlowParallelTimeline({
  nodes,
  selectedNodeId,
  transcripts,
  outcomes,
  onSelectNode,
}: {
  nodes: readonly FlowCommNode[];
  selectedNodeId?: string;
  transcripts: ReadonlyMap<string, TranscriptSnapshot>;
  outcomes?: ReadonlyMap<string, MemberOutcome>;
  onSelectNode: (nodeId: string) => void;
}) {
  const participants = nodes.filter((node) => node.role !== 'orchestrator');
  if (participants.length === 0) return null;

  const entries: TimelineEntry[] = participants.map((node) => {
    const startMs = parseMs(node.startedAt);
    const settledMs = parseMs(node.settledAt);
    const endMs =
      settledMs ??
      (startMs !== undefined && node.elapsedMs !== undefined ? startMs + node.elapsedMs : undefined);
    return { node, startMs, endMs };
  });

  const rootNode = nodes.find((node) => node.role === 'orchestrator');
  const rootStartMs = parseMs(rootNode?.startedAt);
  const rootEndMs =
    parseMs(rootNode?.settledAt) ??
    (rootStartMs !== undefined && rootNode?.elapsedMs !== undefined
      ? rootStartMs + rootNode.elapsedMs
      : undefined);

  const hasUntimedClosing = entries.some(
    (entry) =>
      entry.node.role === 'closing' &&
      (entry.startMs === undefined || (entry.endMs === undefined && entry.node.elapsedMs === undefined)),
  );
  const knownStarts = [
    ...entries.map((e) => e.startMs),
    ...(!hasUntimedClosing ? [rootStartMs] : []),
  ].filter((v): v is number => v !== undefined);
  const knownEnds = [
    ...entries.map((e) => e.endMs),
    ...(!hasUntimedClosing ? [rootEndMs] : []),
  ].filter((v): v is number => v !== undefined);
  const minStart = knownStarts.length ? Math.min(...knownStarts) : undefined;
  const maxEnd = knownEnds.length ? Math.max(...knownEnds) : undefined;
  const computedSpan =
    minStart !== undefined && maxEnd !== undefined && maxEnd > minStart ? maxEnd - minStart : 0;
  const totalSpan =
    !hasUntimedClosing && rootNode?.elapsedMs !== undefined && rootNode.elapsedMs > computedSpan
      ? rootNode.elapsedMs
      : computedSpan;
  const spanLabel =
    totalSpan > 0
      ? hasUntimedClosing
        ? t`Members: ${ph({ duration: formatDuration(totalSpan, 'short') })}`
        : formatDuration(totalSpan, 'short')
      : undefined;

  return (
    <section
      aria-label={t`Parallel timeline`}
      className="grid gap-1.5 rounded-lg border bg-card/40 p-2.5"
      data-slot="flow-parallel-timeline"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{t`Execution timeline`}</span>
        {spanLabel ? (
          <span className="tabular-nums text-[11px] text-muted-foreground">
            {spanLabel}
          </span>
        ) : null}
      </div>
      <div className="grid gap-1">
        {entries.map(({ node, startMs, endMs }) => {
          const isSelected = node.id === selectedNodeId;
          const metrics = summarizeTranscriptMetrics(transcripts.get(node.id));
          const usageText =
            formatMemberTokensAndCost(metrics) ??
            (node.stepUsage && node.stepUsage.totalTokens > 0
              ? t`${ph({ tokens: formatTokens(node.stepUsage.totalTokens) })} tokens`
              : undefined);
          const outcome = outcomes?.get(node.id) ?? resolveMemberOutcome(node.status, node.explicitOutcome);
          const showStatusPill = outcome.kind !== 'done';

          const hasTiming =
            totalSpan > 0 &&
            startMs !== undefined &&
            minStart !== undefined &&
            (endMs !== undefined || node.elapsedMs !== undefined);
          const leftPct = hasTiming
            ? Math.max(0, Math.min(94, ((startMs - minStart) / totalSpan) * 100))
            : 0;
          const durationMs =
            startMs !== undefined && endMs !== undefined
              ? Math.max(0, endMs - startMs)
              : node.elapsedMs;
          const widthPct =
            hasTiming && durationMs !== undefined
              ? Math.max(4, Math.min(100 - leftPct, (durationMs / totalSpan) * 100))
              : 0;

          const barTone =
            outcome.kind === 'failed'
              ? 'bg-destructive/75'
              : outcome.kind === 'blocked' || outcome.kind === 'partial'
                ? 'bg-warning/80'
                : outcome.kind === 'running'
                  ? 'bg-status-running-foreground/75'
                  : node.role === 'closing'
                    ? 'bg-primary/80'
                    : 'bg-status-supported-foreground/75';

          const hasMetaLine = Boolean(
            (metrics && metrics.toolCount > 0) || usageText || !hasTiming,
          );

          return (
            <button
              aria-pressed={isSelected}
              className={cn(
                'grid min-w-0 cursor-pointer gap-1 rounded-md border px-2 py-1.5 text-left transition-colors hover:border-primary hover:bg-hover/60',
                isSelected ? 'border-primary bg-hover/50 ring-1 ring-primary/20' : 'border-transparent bg-background/60',
              )}
              key={node.id}
              onClick={() => onSelectNode(node.id)}
              type="button"
            >
              {/* Uniform top row: title + duration + non-normal status pill */}
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <span
                  className="min-w-0 flex-1 truncate font-medium text-foreground"
                  title={node.fullRole || node.label}
                >
                  {node.label}
                </span>
                {node.elapsedMs !== undefined ? (
                  <span className="shrink-0 tabular-nums text-[11px] font-medium text-muted-foreground">
                    {formatDuration(node.elapsedMs, 'short')}
                  </span>
                ) : null}
                {showStatusPill ? (
                  <ClioStatus
                    className="shrink-0 py-0 text-[10px]"
                    label={outcome.label}
                    value={outcomeStatusValue(outcome.kind)}
                  />
                ) : null}
              </div>

              {node.fullRole && node.fullRole !== node.label ? (
                <p
                  className="line-clamp-1 text-[11px] text-muted-foreground"
                  title={node.fullRole}
                >
                  {node.fullRole}
                </p>
              ) : null}

              {hasMetaLine ? (
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                  {metrics && metrics.toolCount > 0 ? (
                    <span className="inline-flex shrink-0 items-center gap-1">
                      <WrenchIcon aria-hidden="true" className="size-3" />
                      <span>
                        {plural(metrics.toolCount, { one: '# tool', other: '# tools' })}
                      </span>
                      {metrics.failedToolCount > 0 ? (
                        <span className="inline-flex items-center gap-0.5 font-medium text-warning-foreground">
                          <AlertTriangleIcon aria-hidden="true" className="size-3 text-warning" />
                          {plural(metrics.failedToolCount, {
                            one: '# failed',
                            other: '# failed',
                          })}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {usageText ? <span className="shrink-0 tabular-nums">{usageText}</span> : null}
                  {!hasTiming ? (
                    <span className="italic text-muted-foreground/80">
                      {node.role === 'closing'
                        ? t`After members, timing not recorded`
                        : t`Timing not recorded`}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {hasTiming ? (
                <div
                  aria-hidden="true"
                  className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted/60"
                >
                  <span
                    className="absolute inset-y-0 left-1/2 w-px bg-border/60"
                  />
                  <span
                    className={cn('absolute inset-y-0 rounded-full transition-all', barTone)}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                </div>
              ) : null}
            </button>
          );
        })}
      </div>
      {totalSpan > 0 ? (
        <div
          aria-hidden="true"
          className="flex items-center justify-between px-2 pt-0.5 text-[10px] tabular-nums text-muted-foreground/80"
        >
          <span>{t`0s`}</span>
          <span>{formatDuration(Math.round(totalSpan / 2), 'short')}</span>
          <span>{formatDuration(totalSpan, 'short')}</span>
        </div>
      ) : null}
    </section>
  );
}
