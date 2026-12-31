import { A2uiCatalogRegistry, A2UI_CLIENT_DATA_MODEL_VERSION } from '@clio/core/v3';
import type {
  A2uiCatalogRow,
  A2uiCatalogRowRejection,
  A2uiCatalogUnresolvedReasonCode,
} from '@clio/core/v3';
import type { Catalog, MessageProcessor } from '@a2ui/web_core/v0_9';
import type { ReactComponentImplementation } from '@a2ui/react/v0_9';
import { useSyncExternalStore } from 'react';
import { KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './app-catalog';
import { wrapKernelComponentWithPresets } from '@clio/view-kit/a2ui/kernel-presets';

const KERNEL = { components: KERNEL_COMPONENTS, functions: KERNEL_FUNCTIONS };

export interface A2uiRegistrySnapshot {
  registry: A2uiCatalogRegistry<ReactComponentImplementation>;
  catalogs: Catalog<ReactComponentImplementation>[];
  isLoading: boolean;
}

interface SessionEntry {
  registry: A2uiCatalogRegistry<ReactComponentImplementation>;
  snapshot: A2uiRegistrySnapshot;
  listeners: Set<() => void>;
  processors: Map<string, MessageProcessor<ReactComponentImplementation>>;
  processorEpoch: number;
  epochListeners: Set<() => void>;
}

/**
 * Session-lifetime state (owner decision, adversarial S6 review — BLOCKING):
 * one entry per (connection scope, session id), created on first use and
 * disposed only when the session's OWNER (`useA2uiSessionRegistry`, called
 * once from `use-workspace-data.ts`, the session's own data hook) unmounts. A
 * surface mounting or unmounting (`ClioA2UISurface`/`DeferredA2UISurface`)
 * never touches this map — it only reads the current snapshot
 * (`useA2uiRegistrySnapshot`) and registers/unregisters its own processor.
 */
const sessions = new Map<string, SessionEntry>();

function sessionRegistryKey(scope: string, sessionId: string): string {
  return `${scope}\u0000${sessionId}`;
}

function entryForKey(key: string): SessionEntry {
  let entry = sessions.get(key);
  if (!entry) {
    const registry = new A2uiCatalogRegistry<ReactComponentImplementation>(
      KERNEL,
      wrapKernelComponentWithPresets,
    );
    entry = {
      registry,
      snapshot: { registry, catalogs: [], isLoading: true },
      listeners: new Set(),
      processors: new Map(),
      processorEpoch: 0,
      epochListeners: new Set(),
    };
    sessions.set(key, entry);
  }
  return entry;
}

function notify(entry: SessionEntry): void {
  for (const listener of entry.listeners) listener();
}

/**
 * OWNER only: resolves `rows` into the session's shared registry and
 * notifies consumers. `rejectedRows` (S1 adversarial follow-up) are rows
 * the transport layer already dropped for failing schema validation
 * (`decodeA2uiCatalogRows`) — recorded on the registry as `catalog_row_invalid`
 * so a bad marketplace-pack row is inspectable via `reasonFor()` instead of
 * silently vanishing, WITHOUT taking the valid rows (the builtins included)
 * down with it.
 */
export function loadA2uiSessionCatalogs(
  sessionId: string,
  rows: A2uiCatalogRow[] | undefined,
  rejectedRows: A2uiCatalogRowRejection[] | undefined,
  isLoading: boolean,
  scope = '',
): void {
  const entry = entryForKey(sessionRegistryKey(scope, sessionId));
  entry.registry.load(rows ?? [], rejectedRows ?? []);
  entry.snapshot = { registry: entry.registry, catalogs: entry.registry.catalogs(), isLoading };
  notify(entry);
}

/**
 * OWNER only: the session's `GET .../a2ui/catalogs` or `.../a2ui/capabilities`
 * call failed -- records the CALLER-CLASSIFIED typed reason (`code`: an
 * older server missing the routes, a decode failure, or a network error
 * that exhausted its retries -- `registry-failure.ts`) on the shared
 * registry instead of leaving it empty with no explanation, and notifies
 * consumers once.
 */
export function markA2uiSessionRouteUnavailable(
  sessionId: string,
  code: A2uiCatalogUnresolvedReasonCode,
  detail: string,
  scope = '',
): void {
  const entry = entryForKey(sessionRegistryKey(scope, sessionId));
  entry.registry.markRouteUnavailable(code, detail);
  entry.snapshot = {
    registry: entry.registry,
    catalogs: entry.registry.catalogs(),
    isLoading: false,
  };
  notify(entry);
}

/** OWNER only: called when the session closes (`useA2uiSessionRegistry` unmounts). */
export function disposeA2uiSessionRegistry(sessionId: string, scope = ''): void {
  sessions.delete(sessionRegistryKey(scope, sessionId));
}

/** Non-hook accessor for code that runs outside React (the metadata provider callback). */
export function registrySnapshotSync(sessionId: string, scope = ''): A2uiRegistrySnapshot {
  return entryForKey(sessionRegistryKey(scope, sessionId)).snapshot;
}

/** CONSUMER: read-only snapshot subscription — no fetch, no provider registration. */
export function useA2uiRegistrySnapshot(sessionId: string, scope = ''): A2uiRegistrySnapshot {
  const key = sessionRegistryKey(scope, sessionId);
  return useSyncExternalStore(
    (onStoreChange) => {
      const entry = entryForKey(key);
      entry.listeners.add(onStoreChange);
      return () => entry.listeners.delete(onStoreChange);
    },
    () => entryForKey(key).snapshot,
  );
}

/** A surface's processor registers itself so the session-level data-model collector can see it. */
export function registerA2uiSurfaceProcessor(
  sessionId: string,
  surfaceId: string,
  processor: MessageProcessor<ReactComponentImplementation>,
  scope = '',
): void {
  entryForKey(sessionRegistryKey(scope, sessionId)).processors.set(surfaceId, processor);
}

export function unregisterA2uiSurfaceProcessor(
  sessionId: string,
  surfaceId: string,
  scope = '',
  processor?: MessageProcessor<ReactComponentImplementation>,
): void {
  const processors = sessions.get(sessionRegistryKey(scope, sessionId))?.processors;
  if (!processors) return;
  if (processor !== undefined && processors.get(surfaceId) !== processor) return;
  processors.delete(surfaceId);
}

/**
 * Synchronously drops every active-branch surface processor registered for a
 * session and advances its processor epoch so mounted active surfaces tear down
 * stale pre-rewind client edits and rebuild from authoritative post-rewind
 * state before the next ordinary message or action.
 */
export function resetA2uiSessionProcessors(sessionId: string, scope = ''): void {
  const entry = sessions.get(sessionRegistryKey(scope, sessionId));
  if (!entry) return;
  entry.processors.clear();
  entry.processorEpoch += 1;
  for (const listener of entry.epochListeners) listener();
}

const NOOP_SUBSCRIBE = () => () => {};
const ZERO_EPOCH = () => 0;

/**
 * Subscribes an active-branch surface to session-wide rewind/clear processor
 * resets. Non-registering (read-only / durable / audit) viewers pass
 * `enabled = false` so they stay unaffected.
 */
export function useA2uiSessionProcessorEpoch(
  sessionId: string,
  scope = '',
  enabled = true,
): number {
  const key = sessionRegistryKey(scope, sessionId);
  return useSyncExternalStore(
    enabled
      ? (onStoreChange) => {
          const entry = entryForKey(key);
          entry.epochListeners.add(onStoreChange);
          return () => entry.epochListeners.delete(onStoreChange);
        }
      : NOOP_SUBSCRIBE,
    enabled ? () => entryForKey(key).processorEpoch : ZERO_EPOCH,
  );
}

/**
 * `a2uiClientDataModel`'s `surfaces` map (S6 item 3): every registered
 * processor's `getClientDataModel()` for a `sendDataModel` surface, merged.
 * Queried fresh on every call — never cached — so it always reflects
 * whichever surfaces are live right now.
 */
export function collectA2uiClientDataModelSurfaces(
  sessionId: string,
  scope = '',
): Record<string, unknown> {
  const entry = sessions.get(sessionRegistryKey(scope, sessionId));
  if (!entry) return {};
  const surfaces: Record<string, unknown> = {};
  for (const processor of entry.processors.values()) {
    const model = processor.getClientDataModel(A2UI_CLIENT_DATA_MODEL_VERSION);
    if (model) Object.assign(surfaces, model.surfaces);
  }
  return surfaces;
}
