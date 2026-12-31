import {
  A2uiCatalogRegistry,
  buildA2uiClientCapabilities,
  orderSupportedCatalogIds,
  serverA2uiClientCatalogIds,
  type A2uiClientMetadataSnapshot,
  type ClioRepository,
} from '@clio/core/v3';
import type { QueryClient } from '@tanstack/react-query';
import { KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './app-catalog';
import { wrapKernelComponentWithPresets } from '@clio/view-kit/a2ui/kernel-presets';
import { A2UI_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { a2uiCapabilitiesQueryKey, a2uiCatalogsQueryKey } from './processor-store';
import { shouldRetryA2uiRegistryFailure } from './registry-failure';
import { shareA2uiCatalogRows } from './shared-catalog-rows';

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Negotiate a newly created session before its first send and warm the route's queries. */
export async function firstMessageMetadata(
  repository: Pick<ClioRepository, 'a2uiCatalogs' | 'a2uiCapabilities'>,
  queryClient: QueryClient,
  sessionId: string,
  scope: string,
  signal?: AbortSignal,
): Promise<A2uiClientMetadataSnapshot> {
  signal?.throwIfAborted();
  const [catalogs, capabilities] = await awaitWithAbortSignal(
    Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: a2uiCatalogsQueryKey(scope, sessionId),
        queryFn: ({ signal: querySignal }) =>
          repository.a2uiCatalogs(sessionId, querySignal).then(shareA2uiCatalogRows),
        staleTime: A2UI_CATALOG_STALE_TIME_MS,
        retry: shouldRetryA2uiRegistryFailure,
      }),
      queryClient.fetchQuery({
        queryKey: a2uiCapabilitiesQueryKey(scope, sessionId),
        queryFn: ({ signal: querySignal }) => repository.a2uiCapabilities(sessionId, querySignal),
        staleTime: A2UI_CATALOG_STALE_TIME_MS,
        retry: shouldRetryA2uiRegistryFailure,
      }),
    ]),
    signal,
  );
  signal?.throwIfAborted();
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
  const serverIds = serverA2uiClientCatalogIds(capabilities.value);
  return {
    a2uiClientCapabilities: buildA2uiClientCapabilities(
      orderSupportedCatalogIds(
        registry.supportedCatalogIds(),
        capabilities.value.agent['v0.9'].supportedCatalogIds,
      ),
    ),
    ...(serverIds !== undefined
      ? { serverA2uiClientCapabilities: buildA2uiClientCapabilities(serverIds) }
      : {}),
  };
}
