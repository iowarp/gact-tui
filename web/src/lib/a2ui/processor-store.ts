import {
  a2uiClientCapabilitiesSignature,
  buildA2uiClientCapabilities,
  buildA2uiClientDataModel,
  confirmA2uiClientCapabilities,
  hasAcknowledgedA2uiClientCapabilities,
  isA2uiCapabilitiesPutUnsupported,
  markA2uiCapabilitiesPutUnsupported,
  orderSupportedCatalogIds,
  resetA2uiClientCapabilities,
  serverA2uiClientCatalogIds,
  setA2uiClientMetadataProvider,
  trackA2uiCapabilitiesNegotiation,
  TransportError,
} from '@clio/core/v3';
import type { A2UISurface } from '@clio/core/v3';
import type { ProcessorKeeper } from '@clio/view-kit/a2ui/surface-model';
import { useQueries, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import { A2UI_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import {
  useConnectionSettings,
  useOptionalConnectionScope,
} from '@/providers/connection-provider';
import { classifyA2uiRegistryFailure, shouldRetryA2uiRegistryFailure } from './registry-failure';
import { shareA2uiCatalogRows } from './shared-catalog-rows';
import {
  collectA2uiClientDataModelSurfaces,
  disposeA2uiSessionRegistry,
  loadA2uiSessionCatalogs,
  markA2uiSessionRouteUnavailable,
  registerA2uiSurfaceProcessor,
  registrySnapshotSync,
  unregisterA2uiSurfaceProcessor,
  useA2uiRegistrySnapshot,
  useA2uiSessionProcessorEpoch,
  type A2uiRegistrySnapshot,
} from './registry-store';

export function a2uiCatalogsQueryKey(scope: string, sessionId: string) {
  return ['a2ui-catalogs', scope, sessionId] as const;
}

export function a2uiCapabilitiesQueryKey(scope: string, sessionId: string) {
  return ['a2ui-capabilities', scope, sessionId] as const;
}

/**
 * Reads a session's catalogs again: a plugin update can change what its
 * catalog declares while the cached read still holds the old components.
 */
export function invalidateA2uiSessionCatalogs(
  queryClient: QueryClient,
  scope: string,
  sessionId: string,
): void {
  resetA2uiClientCapabilities(sessionId, scope);
  void queryClient.invalidateQueries({ queryKey: a2uiCatalogsQueryKey(scope, sessionId) });
  void queryClient.invalidateQueries({ queryKey: a2uiCapabilitiesQueryKey(scope, sessionId) });
}

/**
 * Re-checks live server A2UI capability state after an SSE reconnect or gap
 * (where the backend may have detached the live renderer or restarted).
 */
export function renegotiateA2uiSessionCapabilities(
  queryClient: QueryClient,
  scope: string,
  sessionId: string,
): void {
  resetA2uiClientCapabilities(sessionId, scope, { clearPutUnsupported: true });
  void queryClient.invalidateQueries({ queryKey: a2uiCapabilitiesQueryKey(scope, sessionId) });
}

function isCapabilitiesPutUnsupportedError(error: unknown): boolean {
  if (error instanceof TransportError) {
    return error.status === 404 || error.status === 405;
  }
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return status === 404 || status === 405;
  }
  return false;
}

/**
 * OWNER — call once from the session's own data hook
 * (`web/src/hooks/use-workspace-data.ts`), never from a surface, with EVERY
 * session id a mounted surface can reference: the open session itself, any
 * session whose pending interaction owns an A2UI surface, and any session in
 * the open session's own subagent/child closure (a subagent canvas rendering
 * a child session's surface inline). Before S1 item A2, this only ever fetched
 * the "open" session — a surface keyed by another session id read a
 * lazily-created, never-populated registry entry (`registry-store.ts`'s
 * `entryFor`, which defaults `isLoading: true`) that nothing ever resolved,
 * so it stayed on "Resolving the interactive catalog…" forever.
 *
 * Fetches each session's catalogs and agent capability preference order,
 * resolves them into that session's own session-lifetime registry
 * (`registry-store.ts`), and registers the ONE client-metadata provider that
 * dispatches by the session id a repository door is actually calling for —
 * alive for as long as the owner itself is mounted, not tied to whether any
 * particular surface happens to be on screen right now (S6 adversarial
 * review, BLOCKING: a surface scrolling away must never clear the
 * advertisement, and a session with no surface at all must still advertise
 * on its first message).
 */
export function useA2uiSessionRegistry(
  sessionIds: readonly string[],
  loading: SessionResourceLoading & {
    immediateIds?: readonly string[];
    /**
     * Active sessions with a live SSE attachment whose client capabilities
     * should be proactively negotiated via `PUT /v1/sessions/{sid}/a2ui/capabilities`
     * on attach, reconnect, or catalog change, and cleared locally on detach.
     */
    negotiateIds?: readonly string[];
  } = {},
): void {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const uniqueIds = [...new Set(sessionIds.filter((id): id is string => Boolean(id)))];
  const uniqueIdsKey = uniqueIds.join('\u0000');
  const immediate = new Set(loading.immediateIds ?? uniqueIds);
  const negotiateIds = [
    ...new Set((loading.negotiateIds ?? []).filter((id) => uniqueIds.includes(id))),
  ];
  const negotiateIdsKey = negotiateIds.join('\u0000');

  // `retry: shouldRetryA2uiRegistryFailure` (S1 adversarial follow-up): a
  // transient network blip must not stick for the session's whole
  // `staleTime: 60_000` window the way an unconditional `retry: false` did --
  // it retries a real `network_error` a few times with the library's own
  // exponential backoff, but never a `route_unavailable` (404/501, an older
  // server) or a `decode_failed` (a malformed response will not decode
  // differently on a second try).
  const rowsQueries = useQueries({
    queries: uniqueIds.map((id) => ({
      queryKey: a2uiCatalogsQueryKey(scope, id),
      enabled: immediate.has(id) || loading.enabled !== false,
      queryFn: ({ signal }) =>
        (immediate.has(id)
          ? repository.a2uiCatalogs(id, signal)
          : loadSessionResource(loading, signal, () => repository.a2uiCatalogs(id, signal))
        ).then(shareA2uiCatalogRows),
      staleTime: A2UI_CATALOG_STALE_TIME_MS,
      retry: shouldRetryA2uiRegistryFailure,
    })),
  });
  const capsQueries = useQueries({
    queries: uniqueIds.map((id) => ({
      queryKey: a2uiCapabilitiesQueryKey(scope, id),
      enabled: immediate.has(id) || loading.enabled !== false,
      queryFn: ({ signal }) =>
        immediate.has(id)
          ? repository.a2uiCapabilities(id, signal)
          : loadSessionResource(loading, signal, () => repository.a2uiCapabilities(id, signal)),
      staleTime: A2UI_CATALOG_STALE_TIME_MS,
      retry: shouldRetryA2uiRegistryFailure,
    })),
  });

  // `useQueries` returns a fresh array reference every render regardless of
  // whether any query's status actually changed -- fingerprint the
  // terminal-relevant fields so the effects below only rerun on a REAL
  // status/data transition, never on an unrelated parent re-render. Loading
  // ends on the query's own terminal state (`dataUpdatedAt`/`status`
  // reaching success, or the error branch below) -- never a timer.
  const rowsFingerprint = uniqueIds
    .map((id, i) => `${id}:${rowsQueries[i]?.status}:${rowsQueries[i]?.dataUpdatedAt ?? 0}`)
    .join('|');
  const capsFingerprint = uniqueIds
    .map(
      (id, i) =>
        `${id}:${capsQueries[i]?.status}:${capsQueries[i]?.dataUpdatedAt ?? 0}:${capsQueries[i]?.isFetching ? 1 : 0}:${capsQueries[i]?.isStale ? 1 : 0}`,
    )
    .join('|');
  const negotiateFingerprint = negotiateIds
    .map((id) => {
      const index = uniqueIds.indexOf(id);
      const rq = rowsQueries[index];
      const cq = capsQueries[index];
      return `${id}:${rq?.status}:${rq?.dataUpdatedAt ?? 0}:${rq?.isFetching ? 1 : 0}:${cq?.status}:${cq?.dataUpdatedAt ?? 0}:${cq?.isFetching ? 1 : 0}:${cq?.isStale ? 1 : 0}`;
    })
    .join('|');

  useLayoutEffect(() => {
    uniqueIds.forEach((id, index) => {
      const rowsQuery = rowsQueries[index];
      const capsQuery = capsQueries[index];
      if (!rowsQuery || !capsQuery) return;
      if (rowsQuery.isError || capsQuery.isError) {
        // Handled once here, not thrown further: the REAL typed cause
        // (route_unavailable / decode_failed / network_error) is recorded,
        // not one blanket "server does not support the routes" message that
        // used to fire for a transient 500 or a malformed response exactly
        // the same as a genuine 404 from an older server (S1 adversarial
        // follow-up, `registry-failure.ts`). Prefers the catalogs query's
        // own error when both failed -- it is the one this session's
        // surfaces actually render from.
        const failure = classifyA2uiRegistryFailure(
          rowsQuery.isError ? rowsQuery.error : capsQuery.error,
        );
        markA2uiSessionRouteUnavailable(id, failure.code, failure.detail, scope);
        return;
      }
      loadA2uiSessionCatalogs(
        id,
        rowsQuery.data?.rows,
        rowsQuery.data?.rejected,
        rowsQuery.isPending && !rowsQuery.data,
        scope,
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, uniqueIdsKey, rowsFingerprint, capsFingerprint]);

  // Dispose only the entries that LEFT the set or belonged to a previous
  // connection scope. Disposing a still-referenced id (e.g. the open session
  // when a child session joins) would delete the entry mounted surfaces are
  // subscribed to and drop their registered processors -- they would never
  // see the reloaded registry.
  const ownedEntriesRef = useRef<{ scope: string; ids: string[] }>({ scope, ids: [] });
  useLayoutEffect(() => {
    const prev = ownedEntriesRef.current;
    const current = new Set(uniqueIds);
    for (const id of prev.ids) {
      if (prev.scope !== scope || !current.has(id)) {
        disposeA2uiSessionRegistry(id, prev.scope);
      }
    }
    ownedEntriesRef.current = { scope, ids: uniqueIds };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, uniqueIdsKey]);
  useLayoutEffect(
    () => () => {
      for (const id of ownedEntriesRef.current.ids) {
        disposeA2uiSessionRegistry(id, ownedEntriesRef.current.scope);
      }
    },
    [],
  );

  // When an actively negotiated session detaches (route switch, scope change,
  // or unmount), its live SSE stream closes and the server detaches the live
  // renderer. Clear local acknowledgement and mark cached capabilities stale
  // so re-opening fetches fresh server state instead of assuming prior ack.
  const ownedNegotiateRef = useRef<{ scope: string; ids: string[] }>({ scope, ids: [] });
  useLayoutEffect(() => {
    const prev = ownedNegotiateRef.current;
    const current = new Set(negotiateIds);
    for (const id of prev.ids) {
      if (prev.scope !== scope || !current.has(id)) {
        resetA2uiClientCapabilities(id, prev.scope);
        void queryClient.invalidateQueries({
          queryKey: a2uiCapabilitiesQueryKey(prev.scope, id),
        });
      }
    }
    ownedNegotiateRef.current = { scope, ids: negotiateIds };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, negotiateIdsKey, queryClient]);
  useLayoutEffect(
    () => () => {
      for (const id of ownedNegotiateRef.current.ids) {
        resetA2uiClientCapabilities(id, ownedNegotiateRef.current.scope);
        void queryClient.invalidateQueries({
          queryKey: a2uiCapabilitiesQueryKey(ownedNegotiateRef.current.scope, id),
        });
      }
    },
    [queryClient],
  );

  // Proactive once-on-attach / on-change negotiation for live sessions:
  // compares fresh `GET .../a2ui/capabilities` `client` state against local
  // resolved catalogs and sends one `PUT` only when `client` is null or differs.
  const activePutControllersRef = useRef<
    Map<string, { signature: string; controller: AbortController }>
  >(new Map());
  useEffect(() => {
    const activeSet = new Set(negotiateIds.map((id) => `${scope}\u0000${id}`));
    for (const [key, entry] of activePutControllersRef.current) {
      if (!activeSet.has(key)) {
        entry.controller.abort();
        activePutControllersRef.current.delete(key);
      }
    }

    for (const id of negotiateIds) {
      const index = uniqueIds.indexOf(id);
      if (index === -1) continue;
      const rowsQuery = rowsQueries[index];
      const capsQuery = capsQueries[index];
      if (!rowsQuery || !capsQuery) continue;
      // Wait for fresh catalog & capability reads before judging server state.
      if (
        rowsQuery.isPending ||
        rowsQuery.isFetching ||
        capsQuery.isPending ||
        capsQuery.isFetching ||
        capsQuery.isStale
      ) {
        continue;
      }
      // If `GET .../a2ui/capabilities` itself failed, do not attempt `PUT`.
      if (capsQuery.isError) continue;

      const preferenceOrder = capsQuery.data?.agent['v0.9'].supportedCatalogIds ?? [];
      const resolvedIds = registrySnapshotSync(id, scope).registry.supportedCatalogIds();
      const orderedIds = rowsQuery.isError
        ? []
        : orderSupportedCatalogIds(resolvedIds, preferenceOrder);
      const caps = buildA2uiClientCapabilities(orderedIds);
      const desiredSignature = a2uiClientCapabilitiesSignature(caps);

      const serverIds = serverA2uiClientCatalogIds(capsQuery.data);
      const serverSignature =
        serverIds !== undefined
          ? a2uiClientCapabilitiesSignature(buildA2uiClientCapabilities(serverIds))
          : undefined;

      if (serverSignature === desiredSignature) {
        confirmA2uiClientCapabilities(id, caps, scope);
        continue;
      }
      if (hasAcknowledgedA2uiClientCapabilities(id, caps, scope)) {
        continue;
      }
      if (isA2uiCapabilitiesPutUnsupported(scope)) {
        continue;
      }

      const key = `${scope}\u0000${id}`;
      const existing = activePutControllersRef.current.get(key);
      if (existing) {
        if (existing.signature === desiredSignature) continue;
        existing.controller.abort();
        activePutControllersRef.current.delete(key);
      }

      const controller = new AbortController();
      activePutControllersRef.current.set(key, { signature: desiredSignature, controller });

      void trackA2uiCapabilitiesNegotiation(
        id,
        caps,
        async () => {
          try {
            const updated = await repository.updateA2uiCapabilities(id, caps, controller.signal);
            if (controller.signal.aborted) return false;
            queryClient.setQueryData(a2uiCapabilitiesQueryKey(scope, id), updated);
            return true;
          } catch (error) {
            if (isCapabilitiesPutUnsupportedError(error)) {
              markA2uiCapabilitiesPutUnsupported(scope);
            }
            return false;
          } finally {
            if (activePutControllersRef.current.get(key)?.controller === controller) {
              activePutControllersRef.current.delete(key);
            }
          }
        },
        scope,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, negotiateIdsKey, negotiateFingerprint, repository, queryClient]);

  useEffect(
    () => () => {
      for (const entry of activePutControllersRef.current.values()) {
        entry.controller.abort();
      }
      activePutControllersRef.current.clear();
    },
    [],
  );

  useLayoutEffect(() => {
    if (uniqueIds.length === 0) return;
    return setA2uiClientMetadataProvider((requestedSessionId) => {
      const index = uniqueIds.indexOf(requestedSessionId);
      if (index === -1) return {};
      const rowsQuery = rowsQueries[index];
      const capsQuery = capsQueries[index];
      const routeUnavailable = Boolean(rowsQuery?.isError || capsQuery?.isError);
      const dataModelSurfaces = collectA2uiClientDataModelSurfaces(requestedSessionId, scope);
      const a2uiClientDataModel = buildA2uiClientDataModel(dataModelSurfaces);
      // While the initial catalog or capability reads are still in flight,
      // omit `a2uiClientCapabilities` so `prepareA2uiClientMetadata` awaits
      // negotiation instead of sending an empty premature list.
      if (!routeUnavailable && (rowsQuery?.isPending || capsQuery?.isPending)) {
        return a2uiClientDataModel ? { a2uiClientDataModel } : {};
      }
      const preferenceOrder = capsQuery?.data?.agent['v0.9'].supportedCatalogIds ?? [];
      // A plain callback invoked outside React (not a hook), so it reads the
      // shared store through its non-hook accessor.
      const resolvedIds = registrySnapshotSync(requestedSessionId, scope).registry.supportedCatalogIds();
      // S1 item 3 (no-silent-fallback): a broken/unavailable registry route
      // advertises NO catalogs -- never the client's own well-known fallback
      // ids. Before this fix, a parse failure here still advertised
      // `[clio-workspace, basic]`, which happened to intersect the session's
      // producible set, so the server's `select_catalog` picked a catalog
      // this client could not actually render and `create_a2ui_surface`
      // returned `created: true` for it -- the root cause of "Interactive
      // surface unavailable" reported alongside a successful-looking tool
      // result. Advertising nothing makes the server refuse with a typed
      // `a2ui_catalog_no_client_match` reason instead.
      const orderedIds = routeUnavailable
        ? []
        : orderSupportedCatalogIds(resolvedIds, preferenceOrder);
      // Only trust `capsQuery.data.client` when the capability read is fresh.
      const freshServerIds =
        !capsQuery?.isError && !capsQuery?.isFetching && !capsQuery?.isStale
          ? serverA2uiClientCatalogIds(capsQuery?.data)
          : undefined;
      return {
        a2uiClientCapabilities: buildA2uiClientCapabilities(orderedIds),
        a2uiClientDataModel,
        ...(freshServerIds !== undefined
          ? { serverA2uiClientCapabilities: buildA2uiClientCapabilities(freshServerIds) }
          : {}),
      };
    }, scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, uniqueIdsKey, rowsFingerprint, capsFingerprint]);
}

/**
 * CONSUMER — read the session-lifetime registry a surface's session already
 * has open. Never fetches, never registers the metadata provider, and is
 * unaffected by any other surface mounting or unmounting.
 */
export function useA2uiCatalogRegistry(sessionId: string): A2uiRegistrySnapshot {
  const scope = useOptionalConnectionScope();
  return useA2uiRegistrySnapshot(sessionId, scope);
}

/**
 * Keeps a surface's processor in its session's registry, so the ONE metadata provider can
 * aggregate what the person entered in it. `register: false` keeps nothing (a read-only or
 * saved surface). A rewind of the session gives another keeper, which starts the surface anew.
 */
export function useA2uiProcessorKeeper(
  surface: Pick<A2UISurface, 'id' | 'session_id'>,
  register: boolean,
): ProcessorKeeper {
  const scope = useOptionalConnectionScope();
  const epoch = useA2uiSessionProcessorEpoch(surface.session_id, scope, register);
  const { id, session_id: sessionId } = surface;
  return useMemo(
    () => ({
      keep: (processor) => {
        if (register) registerA2uiSurfaceProcessor(sessionId, id, processor, scope);
      },
      release: (processor) => {
        if (register) unregisterA2uiSurfaceProcessor(sessionId, id, scope, processor);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a rewound session starts anew
    [id, sessionId, scope, register, epoch],
  );
}
