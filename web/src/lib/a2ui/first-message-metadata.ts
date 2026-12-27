import {
  A2uiCatalogRegistry,
  buildA2uiClientCapabilities,
  orderSupportedCatalogIds,
  type ClioRepository,
} from '@clio/core/v3';
import type { QueryClient } from '@tanstack/react-query';
import { KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './kernel-catalog';
import { wrapKernelComponentWithPresets } from './kernel-presets';
import { A2UI_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { a2uiCapabilitiesQueryKey, a2uiCatalogsQueryKey } from './processor-store';
import { shouldRetryA2uiRegistryFailure } from './registry-failure';
import { shareA2uiCatalogRows } from './shared-catalog-rows';

/** Negotiate a newly created session before its first send and warm the route's queries. */
export async function firstMessageMetadata(
  repository: Pick<ClioRepository, 'a2uiCatalogs' | 'a2uiCapabilities'>,
  queryClient: QueryClient,
  sessionId: string,
  scope: string,
) {
  const [catalogs, capabilities] = await Promise.allSettled([
    queryClient.fetchQuery({
      queryKey: a2uiCatalogsQueryKey(scope, sessionId),
      queryFn: ({ signal }) => repository.a2uiCatalogs(sessionId, signal).then(shareA2uiCatalogRows),
      staleTime: A2UI_CATALOG_STALE_TIME_MS,
      retry: shouldRetryA2uiRegistryFailure,
    }),
    queryClient.fetchQuery({
      queryKey: a2uiCapabilitiesQueryKey(scope, sessionId),
      queryFn: ({ signal }) => repository.a2uiCapabilities(sessionId, signal),
      staleTime: A2UI_CATALOG_STALE_TIME_MS,
      retry: shouldRetryA2uiRegistryFailure,
    }),
  ]);
  // Match the session registry's failure behavior: never advertise a catalog
  // without having resolved its real components and the agent's capabilities.
  if (catalogs.status === 'rejected' || capabilities.status === 'rejected') {
    return { a2uiClientCapabilities: buildA2uiClientCapabilities([]) };
  }
  const registry = new A2uiCatalogRegistry(
    { components: KERNEL_COMPONENTS, functions: KERNEL_FUNCTIONS },
    wrapKernelComponentWithPresets,
  );
  registry.load(catalogs.value.rows, catalogs.value.rejected);
  return {
    a2uiClientCapabilities: buildA2uiClientCapabilities(
      orderSupportedCatalogIds(
        registry.supportedCatalogIds(),
        capabilities.value.agent['v0.9'].supportedCatalogIds,
      ),
    ),
  };
}
