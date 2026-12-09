import type { TranscriptSnapshot } from '@clio/core/v3';
import { WrenchIcon } from 'lucide-react';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FlowCommNode } from './flow-communication-model';
import {
  formatMemberTokensAndCost,
  summarizeTranscriptMetrics,
} from './flow-member-transcript';
import { ClioStatus } from './status';
import { plural, t } from '@lingui/core/macro';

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

/**
 * Proportional parallel timeline of participants in the flow: shows at a glance
 * which members ran in parallel, how long each took, how many tools they called,
 * and their token/cost footprint. Clicking any row focuses that member in the
 * Flow Explorer.
 */
export function FlowParallelTimeline({
  nodes,
  selectedNodeId,
  transcripts,
  onSelectNode,
}: {
  nodes: readonly FlowCommNode[];
  selectedNodeId?: string;
  transcripts: ReadonlyMap<string, TranscriptSnapshot>;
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

  const knownStarts = entries.map((e) => e.startMs).filter((v): v is number => v !== undefined);
  const knownEnds = entries.map((e) => e.endMs).filter((v): v is number => v !== undefined);
  const minStart = knownStarts.length ? Math.min(...knownStarts) : undefined;
  const maxEnd = knownEnds.length ? Math.max(...knownEnds) : undefined;
  const totalSpan =
    minStart !== undefined && maxEnd !== undefined && maxEnd > minStart ? maxEnd - minStart : 0;

  return (
    <section
      aria-label={t`Parallel timeline`}
      className="grid gap-1.5 rounded-lg border bg-card/40 p-2.5"
      data-slot="flow-parallel-timeline"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{t`Execution timeline`}</span>
        {totalSpan > 0 ? (
          <span className="tabular-nums text-[11px] text-muted-foreground">
            {formatDuration(totalSpan, 'compact')}
          </span>
        ) : null}
      </div>
      <div className="grid gap-1">
        {entries.map(({ node, startMs, endMs }) => {
          const isSelected = node.id === selectedNodeId;
          const metrics = summarizeTranscriptMetrics(transcripts.get(node.id));
          const usageText = formatMemberTokensAndCost(metrics);
          const leftPct =
            totalSpan > 0 && startMs !== undefined && minStart !== undefined
              ? Math.max(0, Math.min(94, ((startMs - minStart) / totalSpan) * 100))
              : 0;
          const widthPct =
            totalSpan > 0 && startMs !== undefined && endMs !== undefined
              ? Math.max(4, Math.min(100 - leftPct, ((endMs - startMs) / totalSpan) * 100))
              : node.elapsedMs !== undefined && totalSpan > 0
                ? Math.max(4, Math.min(100, (node.elapsedMs / totalSpan) * 100))
                : 100;

          const barTone =
            node.status === 'failed'
              ? 'bg-destructive/75'
              : node.status === 'running'
                ? 'bg-status-running-foreground/75'
                : node.role === 'closing'
                  ? 'bg-primary/80'
                  : 'bg-status-supported-foreground/75';

          return (
            <button
              aria-pressed={isSelected}
              className={cn(
                'grid cursor-pointer gap-1 rounded-md border px-2 py-1.5 text-left transition-colors hover:border-primary hover:bg-hover/60',
                isSelected ? 'border-primary bg-hover/50 ring-1 ring-primary/20' : 'border-transparent bg-background/60',
              )}
              key={node.id}
              onClick={() => onSelectNode(node.id)}
              type="button"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="min-w-[11rem] flex-1 truncate font-medium text-foreground" title={node.label}>
                  {node.label}
                </span>
                {metrics && metrics.toolCount > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                    <WrenchIcon aria-hidden="true" className="size-3" />
                    {plural(metrics.toolCount, { one: '# tool', other: '# tools' })}
                  </span>
                ) : null}
                {usageText ? (
                  <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                    {usageText}
                  </span>
                ) : null}
                {node.elapsedMs !== undefined ? (
                  <span className="shrink-0 tabular-nums text-[11px] font-medium text-foreground">
                    {formatDuration(node.elapsedMs, 'compact')}
                  </span>
                ) : null}
                <ClioStatus
                  className="shrink-0 py-0 text-[10px]"
                  label={node.statusLabel}
                  value={node.status}
                />
              </div>
              <div
                aria-hidden="true"
                className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted/60"
              >
                <span
                  className={cn('absolute inset-y-0 rounded-full transition-all', barTone)}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
