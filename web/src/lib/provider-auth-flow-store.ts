import type { ProviderAuthStart } from '@clio/core/v3';
import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'clio.provider.auth-flow.v1';
const DEFAULT_TTL_MS = 15 * 60 * 1000;

export interface SharedProviderAuthState {
  flow?: ProviderAuthStart;
  providerLabel?: string;
  stage?: string;
  launchError?: string;
  failedReason?: string;
  updatedAt: number;
}

type StoreMap = Record<string, SharedProviderAuthState>;

const EMPTY_STATE: SharedProviderAuthState = { updatedAt: 0 };
const listeners = new Set<() => void>();
let cache: StoreMap | null = null;

function keyFor(endpoint: string, providerId: string): string {
  return `${endpoint}::${providerId}`;
}

function isExpired(entry: SharedProviderAuthState, now = Date.now()): boolean {
  return now - entry.updatedAt > DEFAULT_TTL_MS;
}

function readStore(): StoreMap {
  if (cache) return cache;
  if (typeof window === 'undefined') {
    cache = {};
    return cache;
  }
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cache = {};
      return cache;
    }
    const parsed = JSON.parse(raw) as StoreMap;
    const now = Date.now();
    const cleaned: StoreMap = {};
    for (const [key, entry] of Object.entries(parsed ?? {})) {
      if (!entry || typeof entry !== 'object') continue;
      if (isExpired(entry, now)) continue;
      if (!entry.flow && !entry.stage && !entry.launchError && !entry.failedReason) continue;
      cleaned[key] = entry;
    }
    cache = cleaned;
    return cache;
  } catch {
    cache = {};
    return cache;
  }
}

function writeStore(next: StoreMap): void {
  cache = next;
  if (typeof window !== 'undefined') {
    try {
      const keys = Object.keys(next);
      if (keys.length === 0) window.sessionStorage.removeItem(STORAGE_KEY);
      else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private-mode failures.
    }
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getProviderAuthFlowState(
  endpoint: string,
  providerId: string,
): SharedProviderAuthState {
  if (!providerId) return EMPTY_STATE;
  const entry = readStore()[keyFor(endpoint, providerId)];
  if (!entry || isExpired(entry)) return EMPTY_STATE;
  return entry;
}

export function patchProviderAuthFlowState(
  endpoint: string,
  providerId: string,
  patch: Partial<Omit<SharedProviderAuthState, 'updatedAt'>>,
): void {
  if (!providerId) return;
  const key = keyFor(endpoint, providerId);
  const current = readStore();
  const prev = current[key] ?? EMPTY_STATE;
  const nextEntry: SharedProviderAuthState = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  if (!nextEntry.flow && !nextEntry.stage && !nextEntry.launchError && !nextEntry.failedReason) {
    if (!(key in current)) return;
    const next = { ...current };
    delete next[key];
    writeStore(next);
    return;
  }
  writeStore({ ...current, [key]: nextEntry });
}

export function clearProviderAuthFlowState(endpoint: string, providerId: string): void {
  if (!providerId) return;
  const key = keyFor(endpoint, providerId);
  const current = readStore();
  if (!(key in current)) return;
  const next = { ...current };
  delete next[key];
  writeStore(next);
}

export function useProviderAuthFlowState(
  endpoint: string,
  providerId: string,
): SharedProviderAuthState {
  return useSyncExternalStore(
    subscribe,
    () => getProviderAuthFlowState(endpoint, providerId),
    () => EMPTY_STATE,
  );
}
