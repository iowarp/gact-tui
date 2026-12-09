import type { Message, ToolInvocation, TranscriptSnapshot } from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { formatTokens } from '@/lib/fleet-usage';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ContentMarkdown } from './content-markdown';
import { ClioToolInvocation } from './tool-invocation';
import { getToolStatus } from './tool-presentation';
import { TranscriptReasoningPassage } from './transcript-reasoning-passage';
import { ph, plural, t } from '@lingui/core/macro';

export interface FlowMemberMetrics {
  totalTokens: number;
  costUsd: number;
  toolCount: number;
  failedToolCount: number;
  turnCount: number;
  reasoningCount: number;
}

export type MemberOutcomeKind = 'done' | 'blocked' | 'partial' | 'failed' | 'running' | 'queued';

export interface MemberOutcome {
  kind: MemberOutcomeKind;
  label: string;
}

export function summarizeTranscriptMetrics(
  snapshot: TranscriptSnapshot | undefined,
): FlowMemberMetrics | undefined {
  if (!snapshot) return undefined;
  let totalTokens = 0;
  let costUsd = 0;
  let toolCount = 0;
  let failedToolCount = 0;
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
  for (const tool of snapshot.tools ?? []) {
    const status = getToolStatus(tool);
    if (status === 'failed' || status === 'denied') failedToolCount += 1;
  }
  toolCount = Math.max(seenToolIds.size, snapshot.tools?.length ?? 0);
  return { totalTokens, costUsd, toolCount, failedToolCount, turnCount, reasoningCount };
}

/**
 * Determine a participant's honest outcome rather than blindly echoing transport
 * completion when the member itself reported being blocked or partial.
 */
export function inferMemberOutcome(
  resultText: string | undefined,
  rawStatus: string,
  explicitOutcome?: string,
): MemberOutcome {
  const explicit = explicitOutcome?.trim().toLowerCase();
  if (explicit === 'blocked') return { kind: 'blocked', label: t`Blocked` };
  if (explicit === 'partial') return { kind: 'partial', label: t`Partial` };
  if (explicit === 'failed') return { kind: 'failed', label: t`Failed` };
  if (explicit === 'done' || explicit === 'completed') return { kind: 'done', label: t`Completed` };

  if (rawStatus === 'failed' || rawStatus === 'cancelled' || rawStatus === 'task_state_uncertain') {
    return { kind: 'failed', label: rawStatus === 'cancelled' ? t`Cancelled` : t`Failed` };
  }
  if (rawStatus === 'running') return { kind: 'running', label: t`Running` };
  if (rawStatus === 'queued' || rawStatus === 'pending') return { kind: 'queued', label: t`Waiting` };

  const head = (resultText ?? '').trim().slice(0, 360);
  if (
    head &&
    /\b(?:audit\s+blocked|blocked\s+by|cannot\s+complete|unable\s+to\s+(?:complete|inspect|access|verify|audit)|could\s+not\s+(?:find|read|inspect|access)\s+any)\b/iu.test(
      head,
    )
  ) {
    return { kind: 'blocked', label: t`Blocked` };
  }
  if (
    head &&
    /\b(?:partial(?:ly)?\s+(?:completed|audited|blocked|inspected)|only\s+\d+\s+of\s+\d+\s+files?)\b/iu.test(
      head,
    )
  ) {
    return { kind: 'partial', label: t`Partial` };
  }
  return { kind: 'done', label: t`Completed` };
}

export function formatToolCountSummary(metrics: FlowMemberMetrics | undefined): string | undefined {
  if (!metrics || metrics.toolCount <= 0) return undefined;
  const total = plural(metrics.toolCount, { one: '# tool', other: '# tools' });
  if (metrics.failedToolCount > 0) {
    const failed = plural(metrics.failedToolCount, { one: '# failed', other: '# failed' });
    return t`${total}, ${failed}`;
  }
  return total;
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

function messageText(message: Message): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n\n')
    .trim();
}

const INITIAL_BLOCKS_PER_TURN = 8;

/**
 * Full inline member transcript rendered inside the Flow Explorer using the
 * main transcript's shared tool-call and reasoning components, with head+fold
 * instead of nested scroll boxes.
 */
export function FlowMemberTranscript({
  snapshot,
  sessionId,
  isLoading,
}: {
  snapshot?: TranscriptSnapshot;
  sessionId?: string;
  isLoading: boolean;
}) {
  const [expandedTurns, setExpandedTurns] = useState<Record<string, boolean>>({});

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
    <div className="grid min-w-0 gap-2.5" data-slot="flow-member-transcript">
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
              <div className="border-t px-2.5 py-2 text-xs leading-relaxed">
                <ContentMarkdown>{text}</ContentMarkdown>
              </div>
            </details>
          );
        }

        const turnNumber = assistantTurnById.get(message.id) ?? 1;
        const turnToolBlocks = message.blocks.filter((block) => block.type === 'tool');
        const renderableBlocks = message.blocks.filter(
          (block) =>
            block.type === 'reasoning' ||
            block.type === 'tool' ||
            (block.type === 'text' && block.text.trim().length > 0),
        );
        const isTurnExpanded = Boolean(expandedTurns[message.id]);
        const hiddenCount =
          !isTurnExpanded && renderableBlocks.length > INITIAL_BLOCKS_PER_TURN
            ? renderableBlocks.length - INITIAL_BLOCKS_PER_TURN
            : 0;
        const shownBlocks = hiddenCount
          ? renderableBlocks.slice(0, INITIAL_BLOCKS_PER_TURN)
          : renderableBlocks;

        return (
          <div className="grid min-w-0 gap-1.5 rounded-md border bg-background/60 p-2" key={message.id}>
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

            <div className="grid min-w-0 gap-1">
              {shownBlocks.map((block) => {
                if (block.type === 'reasoning') {
                  return (
                    <TranscriptReasoningPassage
                      durationMs={block.duration_ms}
                      id={`flow-${message.id}-${block.id}`}
                      key={block.id}
                      text={block.text}
                    />
                  );
                }
                if (block.type === 'tool') {
                  const tool = toolsById.get(block.tool_id);
                  if (!tool) return null;
                  return (
                    <ClioToolInvocation
                      compact
                      key={block.id}
                      sessionId={sessionId}
                      tool={tool}
                    />
                  );
                }
                if (block.type === 'text' && block.text.trim()) {
                  return (
                    <div className="pt-1 text-xs leading-relaxed text-foreground" key={block.id}>
                      <ContentMarkdown>{block.text}</ContentMarkdown>
                    </div>
                  );
                }
                return null;
              })}
            </div>

            {hiddenCount > 0 ? (
              <Button
                className="h-6 justify-self-start cursor-pointer px-2 text-[11px]"
                onClick={() =>
                  setExpandedTurns((prev) => ({ ...prev, [message.id]: true }))
                }
                size="xs"
                variant="ghost"
              >
                {plural(hiddenCount, {
                  one: 'Show # more item',
                  other: 'Show # more items',
                })}
              </Button>
            ) : isTurnExpanded && renderableBlocks.length > INITIAL_BLOCKS_PER_TURN ? (
              <Button
                className="h-6 justify-self-start cursor-pointer px-2 text-[11px]"
                onClick={() =>
                  setExpandedTurns((prev) => ({ ...prev, [message.id]: false }))
                }
                size="xs"
                variant="ghost"
              >
                {t`Show fewer`}
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
