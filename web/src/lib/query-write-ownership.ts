import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

export interface QueryWriteState<TMeta = undefined> {
  readonly latestAttemptId: number;
  readonly inFlightCount: number;
  readonly status: 'pending' | 'error' | 'settled';
  readonly error?: string;
  readonly meta?: TMeta;
}

export interface QueryWriteTicket {
  readonly attemptId: number;
  readonly keyHash: string;
}

interface KeyBucket {
  state?: QueryWriteState<unknown>;
  listeners: Set<() => void>;
}

interface ClientWriteStore {
  nextAttemptId: number;
  buckets: Map<string, KeyBucket>;
}

const stores = new WeakMap<QueryClient, ClientWriteStore>();

function getStore(queryClient: QueryClient): ClientWriteStore {
  let store = stores.get(queryClient);
  if (!store) {
    store = { nextAttemptId: 0, buckets: new Map() };
    stores.set(queryClient, store);
  }
  return store;
}

function getOrCreateBucket(store: ClientWriteStore, keyHash: string): KeyBucket {
  let bucket = store.buckets.get(keyHash);
  if (!bucket) {
    bucket = { listeners: new Set() };
    store.buckets.set(keyHash, bucket);
  }
  return bucket;
}

function pruneBucketIfIdle(store: ClientWriteStore, keyHash: string, bucket: KeyBucket): void {
  if (bucket.listeners.size === 0 && (!bucket.state || bucket.state.inFlightCount === 0)) {
    store.buckets.delete(keyHash);
  }
}

function notify(bucket: KeyBucket): void {
  for (const listener of bucket.listeners) listener();
}

/**
 * Claim latest-write ownership for one `(QueryClient, QueryKey)` cache entry.
 * Shared across remounts and components on the same `QueryClient`, isolated
 * across independent `QueryClient` instances, and garbage-collected automatically.
 */
export function beginQueryWrite<TMeta = undefined>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  meta?: TMeta,
): QueryWriteTicket {
  const store = getStore(queryClient);
  const keyHash = hashKey(queryKey);
  const bucket = getOrCreateBucket(store, keyHash);
  const attemptId = ++store.nextAttemptId;
  bucket.state = {
    latestAttemptId: attemptId,
    inFlightCount: (bucket.state?.inFlightCount ?? 0) + 1,
    status: 'pending',
    error: undefined,
    meta,
  };
  notify(bucket);
  return { attemptId, keyHash };
}

/**
 * Complete a claimed write on success. Runs `onLatest` only when no newer write
 * has superseded `ticket` for the same `(QueryClient, QueryKey)`.
 */
export function finishQueryWriteSuccess(
  queryClient: QueryClient,
  ticket: QueryWriteTicket,
  onLatest?: () => void,
): boolean {
  const store = stores.get(queryClient);
  const bucket = store?.buckets.get(ticket.keyHash);
  const state = bucket?.state;
  if (!store || !bucket || !state) return false;

  const isLatest = state.latestAttemptId === ticket.attemptId;
  const nextInFlight = Math.max(0, state.inFlightCount - 1);

  if (isLatest) {
    onLatest?.();
  }

  if (nextInFlight === 0) {
    if (isLatest || state.status === 'settled' || bucket.listeners.size === 0) {
      bucket.state = undefined;
    } else {
      bucket.state = { ...state, inFlightCount: 0 };
    }
  } else if (isLatest) {
    // Keep latestAttemptId until superseded in-flight attempts finish so they
    // cannot overwrite the newer committed cache entry, without keeping the UI pending.
    bucket.state = {
      latestAttemptId: state.latestAttemptId,
      inFlightCount: nextInFlight,
      status: 'settled',
      error: undefined,
      meta: undefined,
    };
  } else {
    bucket.state = { ...state, inFlightCount: nextInFlight };
  }

  notify(bucket);
  pruneBucketIfIdle(store, ticket.keyHash, bucket);
  return isLatest;
}

/**
 * Complete a claimed write on error. Superseded attempts never surface errors
 * or disturb newer state; settled errors drop automatically once unobserved.
 */
export function finishQueryWriteError(
  queryClient: QueryClient,
  ticket: QueryWriteTicket,
  errorMessage: string,
  options: { retainError?: boolean } = {},
): boolean {
  const { retainError = true } = options;
  const store = stores.get(queryClient);
  const bucket = store?.buckets.get(ticket.keyHash);
  const state = bucket?.state;
  if (!store || !bucket || !state) return false;

  const isLatest = state.latestAttemptId === ticket.attemptId;
  const nextInFlight = Math.max(0, state.inFlightCount - 1);

  if (nextInFlight === 0) {
    if (isLatest && retainError && bucket.listeners.size > 0) {
      bucket.state = {
        latestAttemptId: state.latestAttemptId,
        inFlightCount: 0,
        status: 'error',
        error: errorMessage,
        meta: state.meta,
      };
    } else if (!isLatest && state.status === 'error' && bucket.listeners.size > 0) {
      bucket.state = { ...state, inFlightCount: 0 };
    } else {
      bucket.state = undefined;
    }
  } else if (isLatest) {
    bucket.state = {
      latestAttemptId: state.latestAttemptId,
      inFlightCount: nextInFlight,
      status: retainError ? 'error' : 'settled',
      error: retainError ? errorMessage : undefined,
      meta: retainError ? state.meta : undefined,
    };
  } else {
    bucket.state = { ...state, inFlightCount: nextInFlight };
  }

  notify(bucket);
  pruneBucketIfIdle(store, ticket.keyHash, bucket);
  return isLatest;
}

/** Clear a settled error for one `(QueryClient, QueryKey)` (e.g. when the user edits again). */
export function clearQueryWriteError(queryClient: QueryClient, queryKey: QueryKey): void {
  const store = stores.get(queryClient);
  if (!store) return;
  const keyHash = hashKey(queryKey);
  const bucket = store.buckets.get(keyHash);
  if (!bucket?.state || bucket.state.status !== 'error') return;

  if (bucket.state.inFlightCount === 0) {
    bucket.state = undefined;
  } else {
    bucket.state = {
      ...bucket.state,
      status: 'settled',
      error: undefined,
      meta: undefined,
    };
  }
  notify(bucket);
  pruneBucketIfIdle(store, keyHash, bucket);
}

/** Subscribe to the current shared write state for `(QueryClient, QueryKey)`. */
export function useQueryWriteState<TMeta = undefined>(
  queryClient: QueryClient,
  queryKey: QueryKey,
): QueryWriteState<TMeta> | undefined {
  const keyHash = hashKey(queryKey);
  const subscribe = useCallback(
    (listener: () => void) => {
      const store = getStore(queryClient);
      const bucket = getOrCreateBucket(store, keyHash);
      bucket.listeners.add(listener);
      return () => {
        bucket.listeners.delete(listener);
        if (bucket.listeners.size === 0 && bucket.state?.inFlightCount === 0) {
          bucket.state = undefined;
        }
        pruneBucketIfIdle(store, keyHash, bucket);
      };
    },
    [queryClient, keyHash],
  );
  const getSnapshot = useCallback(
    () =>
      stores.get(queryClient)?.buckets.get(keyHash)?.state as QueryWriteState<TMeta> | undefined,
    [queryClient, keyHash],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
