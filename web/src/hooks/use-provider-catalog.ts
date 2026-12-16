import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { ProviderCatalog } from '@clio/core/v3';
import { queryKeys } from '@/lib/query-keys';
import { PROVIDER_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/** Shared TanStack Query + targeted refresh mutation for a provider catalog endpoint. */
export function useCatalogQuery(
  queryKey: QueryKey,
  read: (signal?: AbortSignal) => Promise<ProviderCatalog>,
  refreshFn: (providerId?: string) => Promise<ProviderCatalog>,
  enabled = true,
) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    enabled,
    staleTime: PROVIDER_CATALOG_STALE_TIME_MS,
  });
  const refresh = useMutation({
    mutationFn: refreshFn,
    onSuccess: (catalog) => queryClient.setQueryData(queryKey, catalog),
  });
  return { query, refresh };
}

/**
 * Keep the provider catalog fetched without reading it. The caller never
 * re-renders for it, as an unread observer would on every staleness flip.
 */
export function useProviderCatalogWarmup() {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  useQuery({
    queryKey: queryKeys.providerCatalog(settings.endpoint),
    queryFn: ({ signal }) => repository.providerCatalog(false, signal),
    enabled: credentialsReady,
    staleTime: PROVIDER_CATALOG_STALE_TIME_MS,
    notifyOnChangeProps: [],
  });
}

/** Keep the provider catalog warm and expose one explicit, authoritative refresh. */
export function useProviderCatalog(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  const { query, refresh } = useCatalogQuery(
    queryKeys.providerCatalog(settings.endpoint),
    (signal) => repository.providerCatalog(false, signal),
    async (providerId?: string) => {
      if (!providerId) return repository.providerCatalog(true);
      await repository.refreshProviderModels([providerId]);
      // Re-probe only this provider; the others keep their cached evidence.
      return repository.providerCatalog(true, undefined, providerId);
    },
    enabled && credentialsReady,
  );

  // Spreading the query would read, and so track, every field and re-render each
  // caller on any staleness or fetch flip. Inherit from it instead so a caller
  // tracks only the fields it reads.
  return Object.create(query, {
    isRefreshing: { enumerable: true, get: () => query.isFetching || refresh.isPending },
    refreshPending: { enumerable: true, get: () => refresh.isPending },

    refreshCatalog: { enumerable: true, value: refresh.mutate },
  }) as typeof query & {
    isRefreshing: boolean;
    refreshPending: boolean;

    refreshCatalog: typeof refresh.mutate;
  };
}
