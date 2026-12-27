import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  COMPUTE_SURFACE,
  findComputePage,
  readComputeSurface,
  type ComputeEndpoint,
} from '@/components/clio/machines/machine-compute-surface';
import { useRepository } from '@/hooks/use-repository';
import { usePluginPages } from '@/lib/a2ui/plugin-pages';
import { openPluginPage, usePluginPageState } from '@/lib/a2ui/plugin-tab-store';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';

const SIGN_IN_POLL_MS = 30_000;
const IDLE_POLL_MS = 60_000;
const SIGN_IN_SINCE_PREFIX = 'clio.compute-signin-since.v1';

const EMPTY_SINCE: Record<string, string> = {};
const memorySignInSince = new Map<string, Record<string, string>>();
const listeners = new Set<() => void>();

function subscribeSignInSince(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSignInSinceSnapshot(scope: string): Record<string, string> {
  const cached = memorySignInSince.get(scope);
  if (cached) return cached;
  const key = `${SIGN_IN_SINCE_PREFIX}:${scope}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record: Record<string, string> = {};
        for (const [id, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
            record[id] = value;
          }
        }
        memorySignInSince.set(scope, record);
        return record;
      }
    }
  } catch {
    // Fall back to in-memory tracking when storage is unavailable.
  }
  memorySignInSince.set(scope, EMPTY_SINCE);
  return EMPTY_SINCE;
}

function syncSignInSince(scope: string, endpoints: readonly ComputeEndpoint[]): void {
  const current = getSignInSinceSnapshot(scope);
  const next: Record<string, string> = {};
  const nowIso = new Date().toISOString();
  for (const endpoint of endpoints) {
    next[endpoint.id] = endpoint.statusChangedAt ?? current[endpoint.id] ?? nowIso;
  }
  const changed =
    Object.keys(current).length !== Object.keys(next).length ||
    Object.entries(next).some(([id, value]) => current[id] !== value);
  if (!changed) return;
  const stored = Object.keys(next).length === 0 ? EMPTY_SINCE : next;
  memorySignInSince.set(scope, stored);
  const key = `${SIGN_IN_SINCE_PREFIX}:${scope}`;
  try {
    if (stored === EMPTY_SINCE) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(stored));
    }
  } catch {
    // Storage write failures are non-fatal; in-memory state stays current.
  }
  for (const listener of listeners) listener();
}

/** Direct route to Compute's Sites tab that opens sign-in for one site. */
export function computeSignInPath(siteId: string): string {
  return `/compute?tab=sites&connect=${encodeURIComponent(siteId)}`;
}

/**
 * Live Compute sites that currently require the person's sign-in.
 *
 * Reads the shared Relay Compute surface (`clio-relay/compute`) so both Runs
 * and the Notifications bell surface lost site links in "Needs you" and clear
 * them automatically once the link returns.
 */
export function useComputeSitesNeedingSignIn(): readonly ComputeEndpoint[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const pages = usePluginPages();
  const page = useMemo(() => findComputePage(pages), [pages]);
  const pageId = page?.id ?? '';
  const pageState = usePluginPageState(pageId, scope);

  const pageSurfaces = pageState?.surfaces;
  const rawSitesNeedingSignIn = useMemo(() => {
    if (!pageId || !pageSurfaces?.length) return [];
    const surface =
      pageSurfaces.find((entry) => entry.id === COMPUTE_SURFACE) ?? pageSurfaces[0];
    const parsed = surface ? readComputeSurface(pageId, surface) : undefined;
    return (parsed?.endpoints ?? []).filter((endpoint) => endpoint.status === 'needs_sign_in');
  }, [pageId, pageSurfaces]);

  const sinceMap = useSyncExternalStore(
    subscribeSignInSince,
    () => getSignInSinceSnapshot(scope),
    () => EMPTY_SINCE,
  );

  useEffect(() => {
    if (!pageSurfaces?.length) return;
    syncSignInSince(scope, rawSitesNeedingSignIn);
  }, [pageSurfaces, rawSitesNeedingSignIn, scope]);

  const sitesNeedingSignIn = useMemo(
    () =>
      rawSitesNeedingSignIn.map((endpoint) => {
        const since = endpoint.statusChangedAt ?? sinceMap[endpoint.id];
        return since && endpoint.statusChangedAt !== since
          ? { ...endpoint, statusChangedAt: since }
          : endpoint;
      }),
    [rawSitesNeedingSignIn, sinceMap],
  );

  const needsInitialRead = Boolean(page?.available) && (!pageState || pageState.stale);
  useEffect(() => {
    if (!needsInitialRead || !page) return;
    void openPluginPage(repository, page.id, { scope });
  }, [needsInitialRead, page, repository, scope]);

  const hasSignInNeeded = sitesNeedingSignIn.length > 0;
  useEffect(() => {
    if (!page?.available) return;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void openPluginPage(repository, page.id, { scope });
    };
    const timer = window.setInterval(
      refresh,
      hasSignInNeeded ? SIGN_IN_POLL_MS : IDLE_POLL_MS,
    );
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [hasSignInNeeded, page, repository, scope]);

  return sitesNeedingSignIn;
}
