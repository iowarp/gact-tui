import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import {
  assertProvenanceScope,
  ExecutionProvenanceScopeError,
  type ExecutionProvenanceDegradation,
  type ExecutionProvenanceResult,
  type ExecutionProvenanceScope,
  type ProvenanceProviderSummary,
} from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import {
  clearQueryEtag,
  etagFor,
  mergeExecutionProvenance,
  rememberEtag,
} from '@/lib/conditional-poll';
import { retryRead } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { EXECUTION_PROVENANCE_LIMIT, EXECUTION_PROVENANCE_PAGE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';
import { ph, plural, t } from '@lingui/core/macro';

function hasConfirmedScope(
  value: ExecutionProvenanceResult | undefined,
  provenanceScope: ExecutionProvenanceScope,
): value is ExecutionProvenanceResult {
  if (!value) return false;
  if (provenanceScope === 'active') return value.scope === 'active';
  return value.scope === undefined || value.scope === 'audit';
}

/**
 * Owns provider discovery and the selected session execution-provenance snapshot.
 * Workspace Activity reads the active branch (`scope=active`); explicit audit
 * views may pass `'audit'` to retain the full append-only ledger.
 */
export function useExecutionProvenance(
  sessionId: string,
  loading: SessionResourceLoading = {},
  provenanceScope: ExecutionProvenanceScope = 'active',
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const [requestedProviderState, setRequestedProviderState] = useState<{
    scope: string;
    provider: string;
  }>();
  const requestedProvider =
    requestedProviderState?.scope === scope ? requestedProviderState.provider : undefined;
  const setRequestedProvider = useCallback(
    (next: string | undefined) => {
      setRequestedProviderState(next === undefined ? undefined : { scope, provider: next });
    },
    [scope],
  );
  const providers = useQuery({
    queryKey: queryKeys.provenanceProviders(settings.endpoint, scope),
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.provenanceProviders(signal)),
    enabled: loading.enabled !== false,
  });
  const provider = selectProvenanceProvider(
    requestedProvider,
    providers.data?.default_provider,
    providers.data?.providers,
  );
  const providerSummary = providers.data?.providers.find((item) => item.name === provider);
  const canQuery = Boolean(
    sessionId &&
      providerSummary?.configured &&
      providerSummary.queryable &&
      loading.enabled !== false,
  );
  // The newest page first; "Load earlier" widens the read one page at a time.
  const pageOwner = `${scope}\u0000${sessionId}\u0000${provider}\u0000${provenanceScope}`;
  const [page, setPage] = useState({ owner: pageOwner, limit: EXECUTION_PROVENANCE_PAGE });
  const limit = page.owner === pageOwner ? page.limit : EXECUTION_PROVENANCE_PAGE;
  const executionQueryKey = queryKeys.executionProvenance(
    scope,
    sessionId,
    provider,
    limit,
    provenanceScope,
  );
  const execution = useQuery({
    // A large optional graph must not evict the small log/work cache on departure.
    meta: { sessionCache: 'supplementary' },
    queryKey: executionQueryKey,
    // Its own lane: one slow graph read (seconds on a long session) must not hold
    // a shared-queue slot that the quick work, diff and context reads wait on.
    queryFn: async ({ signal }) => {
      const cached = queryClient.getQueryData<ExecutionProvenanceResult>(executionQueryKey);
      const previous = hasConfirmedScope(cached, provenanceScope) ? cached : undefined;
      const cursor = previous?.cursor ?? undefined;
      const etagKey = cursor ?? '';
      try {
        const result = await repository.executionProvenanceConditional(
          sessionId,
          {
            provider,
            scope: provenanceScope,
            limit,
            cursor,
            ifNoneMatch: etagFor(executionQueryKey, Boolean(previous), etagKey),
          },
          signal,
        );
        if (result.status === 304) {
          if (previous) return rememberEtag(executionQueryKey, previous, result.etag, etagKey);
          const fallback = await repository.executionProvenance(
            sessionId,
            { provider, scope: provenanceScope, limit },
            signal,
          );
          return assertProvenanceScope(fallback, provenanceScope);
        }
        const confirmed = assertProvenanceScope(result.data, provenanceScope);
        const merged = mergeExecutionProvenance(previous, confirmed);
        if (confirmed.cursor_reset) {
          clearQueryEtag(executionQueryKey);
          return merged;
        }
        return rememberEtag(executionQueryKey, merged, result.etag, etagKey);
      } catch (error) {
        if (error instanceof ExecutionProvenanceScopeError) {
          clearQueryEtag(executionQueryKey);
          if (provenanceScope === 'active') {
            queryClient.setQueryData(executionQueryKey, undefined);
          }
        }
        throw error;
      }
    },
    enabled: canQuery,
    retry: (failures, error) =>
      error instanceof ExecutionProvenanceScopeError ? false : retryRead(failures, error),
    // A wider page keeps the records already shown until it arrives.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scope &&
      previousQuery.queryKey[2] === sessionId &&
      previousQuery.queryKey[3] === provider &&
      previousQuery.queryKey[5] === provenanceScope &&
      hasConfirmedScope(previous, provenanceScope)
        ? previous
        : undefined,
  });
  const paged = limit < EXECUTION_PROVENANCE_LIMIT;
  const hasEarlier = Boolean(execution.data?.truncated) && paged && !execution.isPlaceholderData;
  const loadingEarlier = execution.isPlaceholderData && execution.isFetching;
  const loadEarlier = useCallback(
    () =>
      setPage({
        owner: pageOwner,
        limit: Math.min(limit + EXECUTION_PROVENANCE_PAGE, EXECUTION_PROVENANCE_LIMIT),
      }),
    [limit, pageOwner, setPage],
  );
  const degradation = useMemo(() => {
    if (providers.isPending) return undefined;
    return executionProvenanceDegradation({
      execution: execution.data,
      executionError: execution.error,
      paged,
      provider,
      providerSummary,
      providersError: providers.error,
    });
  }, [
    execution.data,
    execution.error,
    paged,
    provider,
    providerSummary,
    providers.error,
    providers.isPending,
  ]);

  return {
    degradation,
    execution,
    /** Older records exist beyond the loaded pages. */
    hasEarlier,
    loadEarlier,
    loadingEarlier,
    /** Records asked for so far. */
    limit,
    provider,
    providerSummary,
    providers,
    setProvider: setRequestedProvider,
  };
}

export function selectProvenanceProvider(
  requested: string | undefined,
  defaultProvider: string | undefined,
  providers: readonly ProvenanceProviderSummary[] | undefined,
): string {
  if (requested && providers?.some((provider) => provider.name === requested)) return requested;
  return defaultProvider ?? providers?.[0]?.name ?? 'native';
}

export function executionProvenanceDegradation({
  execution,
  executionError,
  paged,
  provider,
  providerSummary,
  providersError,
}: {
  execution?: ExecutionProvenanceResult;
  executionError?: Error | null;
  /** The read asked for a page of the newest records, not the whole history. */
  paged?: boolean;
  provider: string;
  providerSummary?: ProvenanceProviderSummary;
  providersError?: Error | null;
}): ExecutionProvenanceDegradation | undefined {
  if (providersError) {
    return unavailable(
      'provenance_provider_discovery_unavailable',
      providersError.message || t`The provenance provider catalog is unavailable.`,
      provider,
    );
  }
  if (!providerSummary) {
    return unavailable(
      'provenance_provider_unavailable',
      t`The service did not advertise the ${provider} provenance provider.`,
      provider,
    );
  }
  if (!providerSummary.configured || !providerSummary.queryable) {
    return unavailable(
      'provenance_provider_not_queryable',
      `${providerSummary.name} is ${providerSummary.status} and cannot be queried.`,
      providerSummary.name,
    );
  }
  if (executionError instanceof ExecutionProvenanceScopeError) {
    return unavailable(
      'execution_provenance_active_scope_unavailable',
      executionError.message,
      provider,
    );
  }
  if (executionError) {
    return unavailable(
      'execution_provenance_unavailable',
      executionError.message || t`${provider} execution provenance is unavailable.`,
      provider,
    );
  }
  if (!execution) return undefined;
  // A page of the newest records is truncated by design, and its oldest
  // relationships may point at records on earlier pages; neither is degradation.
  const pageCut = Boolean(paged && execution.truncated);
  const nodeIds = new Set(execution.nodes.map((node) => node.id));
  const danglingEdges = pageCut
    ? 0
    : execution.edges.filter((edge) => !nodeIds.has(edge.source) || !nodeIds.has(edge.target))
        .length;
  const truncated = execution.truncated && !pageCut;
  if (!execution.complete || truncated || danglingEdges) {
    const reasons = [
      !execution.complete ? t`the provider marked the snapshot incomplete` : undefined,
      truncated ? t`the result reached the service limit` : undefined,
      danglingEdges
        ? plural(danglingEdges, {
            one: '# relationship references missing nodes',
            other: '# relationships reference missing nodes',
          })
        : undefined,
    ].filter(Boolean);
    return {
      code: 'execution_provenance_partial',
      reason: t`Partial ${provider} provenance: ${ph({ reasons: reasons.join('; ') })}.`,
      capability: 'execution_provenance',
      recoverable: true,
      provider,
      partial: true,
    };
  }
  return undefined;
}

function unavailable(
  code: string,
  reason: string,
  provider: string,
): ExecutionProvenanceDegradation {
  return {
    code,
    reason,
    capability: 'execution_provenance',
    recoverable: true,
    provider,
    partial: false,
  };
}
