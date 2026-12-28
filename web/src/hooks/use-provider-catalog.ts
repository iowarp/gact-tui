import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import {
  beginQueryWrite,
  finishQueryWriteError,
  finishQueryWriteSuccess,
  useQueryWriteState,
  type QueryWriteTicket,
} from '@/lib/query-write-ownership';
import { PROVIDER_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

interface CatalogRefreshAttempt {
  providerId?: string;
  queryKey: ReturnType<typeof queryKeys.providerCatalog>;
  ticket: QueryWriteTicket;
  repository: ReturnType<typeof useRepository>;
}

function useProviderCatalogQuery(enabled: boolean, notifyOnChangeProps?: []) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryKey = queryKeys.providerCatalog(settings.endpoint, scope);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => repository.providerCatalog(false, signal),
    enabled: enabled && credentialsReady && hasActiveConnection,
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
  const { query, queryKey, scope } = useProviderCatalogQuery(enabled);
  const writeState = useQueryWriteState(queryClient, queryKey);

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
        finishQueryWriteSuccess(queryClient, attempt.ticket, () => {
          queryClient.setQueryData(attempt.queryKey, catalog);
        });
        return catalog;
      } catch (err) {
        finishQueryWriteError(
          queryClient,
          attempt.ticket,
          err instanceof Error ? err.message : String(err),
          { retainError: false },
        );
        throw err;
      }
    },
  });

  const refreshMutate = refresh.mutate;
  const refreshCatalog = useCallback(
    (providerId?: string) => {
      const targetKey = queryKeys.providerCatalog(settings.endpoint, scope);
      const ticket = beginQueryWrite(queryClient, targetKey);
      refreshMutate({
        providerId,
        queryKey: targetKey,
        ticket,
        repository,
      });
    },
    [queryClient, refreshMutate, repository, scope, settings.endpoint],
  );

  const currentScopeRefreshPending = writeState?.status === 'pending';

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
