import { hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import type {
  AsyncProcess,
  ConditionalReadResult,
  CursorPage,
  ExecutionProvenanceEntity,
  ExecutionProvenanceResult,
  ExecutionSessionLineage,
  InteractionRepository,
  PendingInteractionProjection,
} from '@clio/core/v3';

interface EtagEntry {
  etag: string;
  key: string;
}

// Keyed by React Query's stable queryHash (not object identity) so TanStack Query's
// structuralSharing clones never drop the ETag. Bounded and only consulted when the
// query still has cached data (`hasPrevious === true`).
const MAX_ETAG_ENTRIES = 256;
const etagCache = new Map<string, EtagEntry>();
// Query hashes marked for one unconditional read (no cursor, no If-None-Match)
// after a stream reconnect or gap so resolved interactions can never hide behind
// a stale conditional digest.
const unconditionalOnce = new Set<string>();

/** Clear cached ETags and force the next conditional interaction read to be unconditional. */
export function resetConditionalInteractions(
  queryClient: QueryClient,
  scope: string,
): void {
  const queries = queryClient.getQueryCache?.().findAll({
    queryKey: queryKeys.pendingInteractions(scope),
  });
  if (!queries) return;
  for (const query of queries) {
    etagCache.delete(query.queryHash);
    unconditionalOnce.add(query.queryHash);
  }
}

/** Drop any cached ETag associated with one exact query key. */
export function clearQueryEtag(queryKey: QueryKey): void {
  etagCache.delete(hashKey(queryKey));
}

function clearMatchingQueryEtags(
  queryClient: QueryClient,
  queryKey: QueryKey,
  predicate?: (query: Query) => boolean,
): void {
  const queries = queryClient.getQueryCache?.().findAll({ queryKey, predicate });
  if (!queries) return;
  for (const query of queries) {
    etagCache.delete(query.queryHash);
    // Infinite process queries cache per-page ETags under `[...queryKey, pageParam ?? 'first']`.
    etagCache.delete(hashKey([...query.queryKey, 'first']));
    const infiniteData = query.state.data as { pageParams?: readonly unknown[] } | undefined;
    if (Array.isArray(infiniteData?.pageParams)) {
      for (const param of infiniteData.pageParams) {
        if (param !== undefined) {
          etagCache.delete(hashKey([...query.queryKey, param]));
        }
      }
    }
  }
}

/**
 * Reset delta/paginated Activity queries (`processes` active & history plus
 * `execution-provenance`) so the next read fetches an authoritative first page
 * without `updated_since`, `cursor`, or `If-None-Match` after Undo/rewind,
 * `/clear`, or recovery.
 */
export function resetSessionActivityQueries(
  queryClient: QueryClient,
  _endpoint: string,
  sessionId: string,
  options: {
    scope: string;
    includeFamilyProvenance?: boolean;
    predicate?: (query: Query) => boolean;
  },
): Promise<unknown> {
  const processesKey = queryKeys.sessionObservabilityDetail(options.scope, sessionId, 'processes');
  const provenanceKey = options.includeFamilyProvenance
    ? queryKeys.key('execution-provenance', options.scope)
    : queryKeys.key('execution-provenance', options.scope, sessionId);
  const predicate = options.predicate;
  clearMatchingQueryEtags(queryClient, processesKey, predicate);
  clearMatchingQueryEtags(queryClient, provenanceKey, predicate);
  return Promise.all([
    queryClient.resetQueries({ queryKey: processesKey, predicate }),
    queryClient.resetQueries({ queryKey: provenanceKey, predicate }),
  ]);
}

function provenanceTouchesSessions(
  data: unknown,
  affectedSessionIds: ReadonlySet<string>,
): boolean {
  if (!data || typeof data !== 'object') return false;
  const provenance = data as Partial<ExecutionProvenanceResult>;
  if (typeof provenance.session_id === 'string' && affectedSessionIds.has(provenance.session_id)) {
    return true;
  }
  if (
    typeof provenance.root_session_id === 'string' &&
    affectedSessionIds.has(provenance.root_session_id)
  ) {
    return true;
  }
  return Boolean(
    provenance.session_lineage?.some((entry) => affectedSessionIds.has(entry.session_id)),
  );
}

/**
 * Reset execution-provenance queries for a batch of affected sessions and their
 * related family sessions in one pass, without touching unrelated sessions on
 * the same endpoint or connection scope.
 */
export function resetFamilyExecutionProvenanceQueries(
  queryClient: QueryClient,
  scope: string,
  affectedSessionIds: ReadonlySet<string>,
  relatedFamilyIds: ReadonlySet<string> = affectedSessionIds,
): Promise<unknown> {
  if (affectedSessionIds.size === 0 && relatedFamilyIds.size === 0) return Promise.resolve();
  const provenanceKey = queryKeys.key('execution-provenance', scope);
  const predicate = (query: Query) => {
    const targetSessionId = query.queryKey[2];
    if (typeof targetSessionId === 'string' && relatedFamilyIds.has(targetSessionId)) {
      return true;
    }
    return provenanceTouchesSessions(query.state.data, affectedSessionIds);
  };
  clearMatchingQueryEtags(queryClient, provenanceKey, predicate);
  return queryClient.resetQueries({
    queryKey: provenanceKey,
    predicate,
  });
}

/** Read the ETag associated with a cached React Query entry for the same request key. */
export function etagFor(
  queryKey: QueryKey,
  hasPrevious: boolean,
  requestKey = '',
): string | undefined {
  const hash = hashKey(queryKey);
  if (!hasPrevious) {
    etagCache.delete(hash);
    return undefined;
  }
  const entry = etagCache.get(hash);
  return entry && entry.key === requestKey ? entry.etag : undefined;
}

/** Remember the ETag for a cached React Query entry so subsequent polls can send If-None-Match. */
export function rememberEtag<T>(
  queryKey: QueryKey,
  value: T,
  etag: string | undefined,
  requestKey = '',
): T {
  if (etag) {
    const hash = hashKey(queryKey);
    if (etagCache.size >= MAX_ETAG_ENTRIES && !etagCache.has(hash)) {
      const oldest = etagCache.keys().next().value;
      if (oldest !== undefined) etagCache.delete(oldest);
    }
    etagCache.set(hash, { etag, key: requestKey });
  }
  return value;
}

function mergeById<T extends { id: string }>(previous: readonly T[], incoming: readonly T[]): T[] {
  if (incoming.length === 0) return previous as T[];
  const merged = previous.slice();
  const indexById = new Map<string, number>();
  for (let i = 0; i < merged.length; i += 1) {
    indexById.set(merged[i].id, i);
  }
  for (const item of incoming) {
    const existing = indexById.get(item.id);
    if (existing !== undefined) {
      merged[existing] = item;
    } else {
      indexById.set(item.id, merged.length);
      merged.push(item);
    }
  }
  return merged;
}

function entityKey(entity: ExecutionProvenanceEntity): string {
  const candidate =
    entity.id ?? entity.campaign_id ?? entity.workflow_id ?? entity.agent_id ?? entity.name;
  return typeof candidate === 'string' && candidate ? candidate : JSON.stringify(entity);
}

function mergeEntities(
  previous: readonly ExecutionProvenanceEntity[],
  incoming: readonly ExecutionProvenanceEntity[],
): ExecutionProvenanceEntity[] {
  if (incoming.length === 0) return previous as ExecutionProvenanceEntity[];
  const merged = previous.slice();
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < merged.length; i += 1) {
    indexByKey.set(entityKey(merged[i]), i);
  }
  for (const item of incoming) {
    const key = entityKey(item);
    const existing = indexByKey.get(key);
    if (existing !== undefined) {
      merged[existing] = item;
    } else {
      indexByKey.set(key, merged.length);
      merged.push(item);
    }
  }
  return merged;
}

function lineageEqual(
  left: readonly ExecutionSessionLineage[] | undefined,
  right: readonly ExecutionSessionLineage[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a.session_id !== b.session_id ||
      a.status !== b.status ||
      a.updated_at !== b.updated_at ||
      a.label !== b.label
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Merge a `provenance/execution` delta into the cached snapshot.
 * Returns `previous` unchanged (same reference) when nothing changed.
 */
export function mergeExecutionProvenance(
  previous: ExecutionProvenanceResult | undefined,
  incoming: ExecutionProvenanceResult,
): ExecutionProvenanceResult {
  if (!previous || !incoming.delta || incoming.cursor_reset || previous.scope !== incoming.scope) {
    return incoming;
  }
  const hasNewRecords =
    incoming.spans.length > 0 ||
    incoming.nodes.length > 0 ||
    incoming.edges.length > 0 ||
    incoming.campaigns.length > 0 ||
    incoming.workflows.length > 0 ||
    incoming.agents.length > 0;
  const nextLineage =
    incoming.session_lineage && incoming.session_lineage.length > 0
      ? incoming.session_lineage
      : previous.session_lineage;
  const nextCursor = incoming.cursor ?? previous.cursor;
  const nextScope = incoming.scope ?? previous.scope;
  const nextTruncated = previous.truncated || incoming.truncated;
  const nextComplete = previous.complete && incoming.complete;
  if (
    !hasNewRecords &&
    nextCursor === previous.cursor &&
    nextScope === previous.scope &&
    nextTruncated === previous.truncated &&
    nextComplete === previous.complete &&
    lineageEqual(previous.session_lineage, nextLineage)
  ) {
    return previous;
  }
  return {
    ...previous,
    scope: nextScope,
    root_session_id: incoming.root_session_id ?? previous.root_session_id,
    session_lineage: nextLineage,
    complete: nextComplete,
    truncated: nextTruncated,
    provider_health: incoming.provider_health,
    campaigns: mergeEntities(previous.campaigns, incoming.campaigns),
    workflows: mergeEntities(previous.workflows, incoming.workflows),
    agents: mergeEntities(previous.agents, incoming.agents),
    spans: mergeById(previous.spans, incoming.spans),
    nodes: mergeById(previous.nodes, incoming.nodes),
    edges: mergeById(previous.edges, incoming.edges),
    cursor: nextCursor,
    delta: undefined,
    cursor_reset: undefined,
  };
}

/**
 * Merge an `updated_since` delta page of `async-processes` into the cached first page.
 * Returns `previous` unchanged (same reference) when the delta is empty.
 */
export function mergeAsyncProcessesPage(
  previous: CursorPage<AsyncProcess>,
  delta: CursorPage<AsyncProcess>,
): CursorPage<AsyncProcess> {
  if (delta.items.length === 0) {
    return previous;
  }
  const mergedItems = mergeById(previous.items, delta.items);
  const added = mergedItems.length - previous.items.length;
  return {
    ...previous,
    items: mergedItems,
    total: previous.total !== null ? previous.total + added : delta.total,
    revision: delta.revision,
    latest_updated_at: delta.latest_updated_at ?? previous.latest_updated_at,
  };
}

/**
 * Resolve a conditional `interactions` read against the cached projection.
 * Returns `previous` unchanged (same reference) on HTTP 304 or `unchanged: true`.
 */
export function resolveInteractionProjection(
  queryKey: QueryKey,
  previous: PendingInteractionProjection | undefined,
  result: ConditionalReadResult<PendingInteractionProjection>,
): PendingInteractionProjection {
  if (result.status === 304) {
    if (previous) return rememberEtag(queryKey, previous, result.etag);
    return { interactions: [], degradations: [] };
  }
  if (result.data.unchanged && previous) {
    return rememberEtag(queryKey, previous, result.etag);
  }
  return rememberEtag(queryKey, result.data, result.etag);
}

/** Read `interactions` conditionally, reusing the cached object when nothing changed. */
export async function readConditionalInteractions(
  repository: Pick<InteractionRepository, 'pendingInteractionProjectionConditional'>,
  queryClient: QueryClient,
  queryKey: QueryKey,
  rootSessionId: string,
  signal?: AbortSignal,
): Promise<PendingInteractionProjection> {
  const hash = hashKey(queryKey);
  const bypassConditional = unconditionalOnce.delete(hash);
  const previous = queryClient.getQueryData<PendingInteractionProjection>(queryKey);
  const result = await repository.pendingInteractionProjectionConditional(
    rootSessionId,
    bypassConditional
      ? { includeChildren: true }
      : {
          includeChildren: true,
          cursor: previous?.cursor,
          ifNoneMatch: etagFor(queryKey, Boolean(previous)),
        },
    signal,
  );
  return resolveInteractionProjection(queryKey, previous, result);
}
