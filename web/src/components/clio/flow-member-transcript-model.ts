import type { TranscriptSnapshot } from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { formatTokens } from '@/lib/fleet-usage';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { getToolStatus } from './tool-presentation';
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
 * Resolve a participant's outcome from its explicit backend `outcome` field
 * when present, otherwise from its real task status (never by scanning text).
 */
export function resolveMemberOutcome(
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
