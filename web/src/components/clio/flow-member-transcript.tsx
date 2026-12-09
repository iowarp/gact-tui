import type { Message, ToolInvocation, TranscriptSnapshot } from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import { BrainIcon, ChevronRightIcon, WrenchIcon } from 'lucide-react';
import { useRepository } from '@/hooks/use-repository';
import { formatTokens } from '@/lib/fleet-usage';
import { formatDuration } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ContentMarkdown } from './content-markdown';
import { ClioStatus } from './status';
import { ph, plural, t } from '@lingui/core/macro';

export interface FlowMemberMetrics {
  totalTokens: number;
  costUsd: number;
  toolCount: number;
  turnCount: number;
  reasoningCount: number;
}

export function summarizeTranscriptMetrics(
  snapshot: TranscriptSnapshot | undefined,
): FlowMemberMetrics | undefined {
  if (!snapshot) return undefined;
  let totalTokens = 0;
  let costUsd = 0;
  let toolCount = 0;
  let turnCount = 0;
  let reasoningCount = 0;
  const seenToolIds = new Set<string>();

  for (const message of snapshot.messages) {
    if (message.role === 'assistant') turnCount += 1;
    if (message.usage) {
      totalTokens +=
        (message.usage.input || 0) +
        (message.usage.output || 0) +
        (message.usage.cache_read || 0) +
        (message.usage.cache_write || 0);
    }
    if (typeof message.cost_usd === 'number' && Number.isFinite(message.cost_usd)) {
      costUsd += message.cost_usd;
    }
    for (const block of message.blocks) {
      if (block.type === 'tool') {
        seenToolIds.add(block.tool_id);
      } else if (block.type === 'reasoning' && block.text.trim()) {
        reasoningCount += 1;
      }
    }
  }
  toolCount = Math.max(seenToolIds.size, snapshot.tools?.length ?? 0);
  return { totalTokens, costUsd, toolCount, turnCount, reasoningCount };
}

export function formatMemberCost(costUsd: number): string | undefined {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return undefined;
  if (costUsd >= 0.01) return `$${costUsd.toFixed(2)}`;
  return t`under $0.01`;
}

export function formatMemberTokensAndCost(metrics: FlowMemberMetrics | undefined): string | undefined {
  if (!metrics) return undefined;
  const parts: string[] = [];
  if (metrics.totalTokens > 0) {
    parts.push(t`${ph({ tokens: formatTokens(metrics.totalTokens) })} tokens`);
  }
  const cost = formatMemberCost(metrics.costUsd);
  if (cost) parts.push(cost);
  return parts.length ? parts.join(', ') : undefined;
}

/** Load one member's child session transcript inline inside the Flow Explorer. */
export function useFlowMemberTranscript(
  childSessionId: string | undefined,
  enabled: boolean,
  settled: boolean,
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.transcript(settings.endpoint, childSessionId ?? '', 'flow-member'),
    enabled: Boolean(childSessionId) && enabled,
    staleTime: settled ? Infinity : 5_000,
    retry: false,
    queryFn: ({ signal }) =>
      repository.transcript(childSessionId!, signal, { limit: TRANSCRIPT_PAGE_SIZE }),
  });
}

/** Batch-load child session transcripts for all flow members so timeline and inspector share metrics. */
export function useFlowMembersTranscripts(
  entries: readonly { id: string; childSessionId?: string; settled: boolean }[],
): ReadonlyMap<string, TranscriptSnapshot> {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const active = entries.filter((entry): entry is { id: string; childSessionId: string; settled: boolean } =>
    Boolean(entry.childSessionId),
  );
  const results = useQueries({
    queries: active.map((entry) => ({
      queryKey: queryKeys.transcript(settings.endpoint, entry.childSessionId, 'flow-member'),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        repository.transcript(entry.childSessionId, signal, { limit: TRANSCRIPT_PAGE_SIZE }),
      staleTime: entry.settled ? Infinity : 10_000,
      retry: false,
    })),
  });
  const map = new Map<string, TranscriptSnapshot>();
  active.forEach((entry, index) => {
    const data = results[index]?.data;
    if (data) map.set(entry.id, data);
  });
  return map;
}

function summarizeValue(value: unknown, maxLength = 420): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
  }
  try {
    const serialized = JSON.stringify(value, null, 2);
    if (!serialized || serialized === '{}' || serialized === '[]') return undefined;
    return serialized.length > maxLength ? `${serialized.slice(0, maxLength)}…` : serialized;
  } catch {
    return String(value);
  }
}

function toolStateStatus(state: string): { value: 'completed' | 'failed' | 'running' | 'queued'; label: string } {
  const normalized = state.toLowerCase();
  if (normalized === 'completed' || normalized === 'succeeded' || normalized === 'done') {
    return { value: 'completed', label: t`Done` };
  }
  if (normalized === 'failed' || normalized === 'error' || normalized === 'denied') {
    return { value: 'failed', label: t`Failed` };
  }
  if (normalized === 'running' || normalized === 'in_progress') {
    return { value: 'running', label: t`Running` };
  }
  return { value: 'queued', label: t`Queued` };
}

function ToolCallItem({ tool, fallbackId }: { tool?: ToolInvocation; fallbackId: string }) {
  const label = tool?.title || tool?.name || fallbackId;
  const status = tool ? toolStateStatus(tool.state) : undefined;
  const inputSummary = summarizeValue(tool?.input, 600);
  const outputSummary = summarizeValue(tool?.output ?? tool?.output_stream ?? tool?.error, 900);

  return (
    <details className="group rounded-md border bg-background/80 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 hover:bg-hover/60 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
        />
        <WrenchIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground" title={label}>
          {label}
        </span>
        {tool?.duration_ms !== undefined ? (
          <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
            {formatDuration(tool.duration_ms, 'compact')}
          </span>
        ) : null}
        {status ? (
          <ClioStatus className="shrink-0 py-0 text-[10px]" label={status.label} value={status.value} />
        ) : null}
      </summary>
      <div className="grid gap-2 border-t px-2.5 py-2">
        {inputSummary ? (
          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-muted-foreground">{t`Input`}</span>
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-1.5 font-mono text-[11px] leading-relaxed text-foreground">
              {inputSummary}
            </pre>
          </div>
        ) : null}
        {outputSummary ? (
          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-muted-foreground">
              {tool?.error ? t`Error` : t`Output`}
            </span>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-1.5 font-mono text-[11px] leading-relaxed text-foreground">
              {outputSummary}
            </pre>
          </div>
        ) : null}
        {!inputSummary && !outputSummary ? (
          <p className="text-[11px] text-muted-foreground">{t`No input or output recorded.`}</p>
        ) : null}
      </div>
    </details>
  );
}

function ReasoningItem({ text, durationMs }: { text: string; durationMs?: number }) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const firstLine = trimmed.split(/\r?\n/u)[0] ?? '';
  const preview = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
  return (
    <details className="group rounded-md border border-dashed bg-muted/20 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3 shrink-0 transition-transform group-open:rotate-90"
        />
        <BrainIcon aria-hidden="true" className="size-3 shrink-0" />
        <span className="font-medium">{t`Thinking`}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] opacity-80">{preview}</span>
        {durationMs !== undefined ? (
          <span className="shrink-0 tabular-nums text-[11px]">
            {formatDuration(durationMs, 'compact')}
          </span>
        ) : null}
      </summary>
      <div className="max-h-48 overflow-y-auto border-t px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
        <ContentMarkdown>{trimmed}</ContentMarkdown>
      </div>
    </details>
  );
}

function messageText(message: Message): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n\n')
    .trim();
}

/**
 * Full inline member transcript rendered inside the Flow Explorer so the person
 * can inspect thinking, tool calls, results, and every turn without leaving the flow.
 */
export function FlowMemberTranscript({
  snapshot,
  isLoading,
}: {
  snapshot?: TranscriptSnapshot;
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <p className="py-3 text-xs text-muted-foreground">{t`Loading member transcript…`}</p>
    );
  }
  if (!snapshot || snapshot.messages.length === 0) {
    return (
      <p className="py-3 text-xs text-muted-foreground">
        {t`No transcript messages are recorded for this participant yet.`}
      </p>
    );
  }

  const toolsById = new Map<string, ToolInvocation>(
    (snapshot.tools ?? []).map((tool) => [tool.id, tool]),
  );
  const visibleMessages = snapshot.messages.filter(
    (message) => message.role === 'user' || message.role === 'assistant',
  );
  const assistantTurnById = new Map<string, number>();
  let seenAssistants = 0;
  for (const message of visibleMessages) {
    if (message.role === 'assistant') {
      seenAssistants += 1;
      assistantTurnById.set(message.id, seenAssistants);
    }
  }
  const assistantCount = seenAssistants;

  return (
    <div className="grid gap-2.5" data-slot="flow-member-transcript">
      {visibleMessages.map((message, index) => {
        if (message.role === 'user') {
          const text = messageText(message);
          if (!text) return null;
          return (
            <details
              className="group rounded-md border bg-muted/25 text-xs"
              key={message.id}
              open={index === 0 && visibleMessages.length <= 2}
            >
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 transition-transform group-open:rotate-90"
                />
                <span>{t`Prompt`}</span>
                <span className="min-w-0 flex-1 truncate font-normal opacity-80">
                  {text.split(/\r?\n/u)[0]}
                </span>
              </summary>
              <div className="max-h-40 overflow-y-auto border-t px-2.5 py-2 text-xs leading-relaxed">
                <ContentMarkdown>{text}</ContentMarkdown>
              </div>
            </details>
          );
        }

        const turnNumber = assistantTurnById.get(message.id) ?? 1;
        const turnToolBlocks = message.blocks.filter((block) => block.type === 'tool');

        return (
          <div className="grid gap-1.5 rounded-md border bg-background/60 p-2" key={message.id}>
            {assistantCount > 1 || turnToolBlocks.length > 0 ? (
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-medium">
                  {assistantCount > 1 ? t`Turn ${turnNumber}` : t`Response`}
                </span>
                {turnToolBlocks.length > 0 ? (
                  <span>
                    {plural(turnToolBlocks.length, { one: '# tool call', other: '# tool calls' })}
                  </span>
                ) : null}
              </div>
            ) : null}

            {message.blocks.map((block) => {
              if (block.type === 'reasoning') {
                return (
                  <ReasoningItem
                    durationMs={block.duration_ms}
                    key={block.id}
                    text={block.text}
                  />
                );
              }
              if (block.type === 'tool') {
                return (
                  <ToolCallItem
                    fallbackId={block.tool_id}
                    key={block.id}
                    tool={toolsById.get(block.tool_id)}
                  />
                );
              }
              if (block.type === 'text' && block.text.trim()) {
                return (
                  <div className="text-xs leading-relaxed text-foreground" key={block.id}>
                    <ContentMarkdown>{block.text}</ContentMarkdown>
                  </div>
                );
              }
              return null;
            })}
          </div>
        );
      })}
    </div>
  );
}
