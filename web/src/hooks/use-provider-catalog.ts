import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { PROVIDER_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

interface ScopeRefreshState {
  latestAttemptId: number;
  pendingCount: number;
}

interface CatalogRefreshAttempt {
  providerId?: string;
  endpoint: string;
  scope: string;
  attemptId: number;
  repository: ReturnType<typeof useRepository>;
}

function useProviderCatalogQuery(enabled: boolean, notifyOnChangeProps?: []) {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryKey = queryKeys.providerCatalog(settings.endpoint, scope);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => repository.providerCatalog(false, signal),
    enabled: enabled && credentialsReady,
    staleTime: PROVIDER_CATALOG_STALE_TIME_MS,
    notifyOnChangeProps,
  });
  return { query, queryKey, scope };
}

/**
 * Keep the provider catalog fetched without reading it. The caller never
 * re-renders for it, as an unread observer would on every staleness flip.
 */
export function useProviderCatalogWarmup() {
  useProviderCatalogQuery(true, []);
}

/** Keep the provider catalog warm and expose one explicit, authoritative refresh. */
export function useProviderCatalog(enabled = true) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { query, scope } = useProviderCatalogQuery(enabled);
  const mountedRef = useRef(true);
  const nextAttemptIdRef = useRef(0);
  const pendingByScopeRef = useRef(new Map<string, ScopeRefreshState>());
  const [pendingScopes, setPendingScopes] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncPendingScope = useCallback((targetScope: string, pending: boolean) => {
    if (!mountedRef.current) return;
    setPendingScopes((previous) => {
      const has = previous.has(targetScope);
      if (has === pending) return previous;
      const next = new Set(previous);
      if (pending) next.add(targetScope);
      else next.delete(targetScope);
      return next;
    });
  }, []);

  const refresh = useMutation({
    mutationFn: async (attempt: CatalogRefreshAttempt) => {
      try {
        let catalog;
        if (!attempt.providerId) {
          catalog = await attempt.repository.providerCatalog(true);
        } else {
          await attempt.repository.refreshProviderModels([attempt.providerId]);
          // Re-probe only this provider; the others keep their cached evidence.
          catalog = await attempt.repository.providerCatalog(true, undefined, attempt.providerId);
        }
        const entry = pendingByScopeRef.current.get(attempt.scope);
        if (entry && entry.latestAttemptId === attempt.attemptId) {
          queryClient.setQueryData(
            queryKeys.providerCatalog(attempt.endpoint, attempt.scope),
            catalog,
          );
        }
        return catalog;
      } finally {
        const entry = pendingByScopeRef.current.get(attempt.scope);
        if (entry) {
          entry.pendingCount -= 1;
          if (entry.pendingCount <= 0) {
            pendingByScopeRef.current.delete(attempt.scope);
            syncPendingScope(attempt.scope, false);
          }
        }
      }
    },
  });

  const refreshMutate = refresh.mutate;
  const refreshCatalog = useCallback(
    (providerId?: string) => {
      const attemptId = (nextAttemptIdRef.current += 1);
      const existing = pendingByScopeRef.current.get(scope);
      if (existing) {
        existing.latestAttemptId = attemptId;
        existing.pendingCount += 1;
      } else {
        pendingByScopeRef.current.set(scope, {
          latestAttemptId: attemptId,
          pendingCount: 1,
        });
        syncPendingScope(scope, true);
      }
      refreshMutate({
        providerId,
        endpoint: settings.endpoint,
        scope,
        attemptId,
        repository,
      });
    },
    [refreshMutate, repository, scope, settings.endpoint, syncPendingScope],
  );

  const currentScopeRefreshPending = pendingScopes.has(scope);

  // Spreading the query would read, and so track, every field and re-render each
  // caller on any staleness or fetch flip. Inherit from it instead so a caller
  // tracks only the fields it reads.
  return Object.create(query, {
    isRefreshing: {
      enumerable: true,
      get: () => query.isFetching || currentScopeRefreshPending,
    },
    refreshPending: { enumerable: true, get: () => currentScopeRefreshPending },

    refreshCatalog: { enumerable: true, value: refreshCatalog },
  }) as typeof query & {
    isRefreshing: boolean;
    refreshPending: boolean;

    refreshCatalog: (providerId?: string) => void;
  };
}
