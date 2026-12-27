import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { SESSION_CACHE_POLICY, SessionCacheRetainer } from '@/lib/session-cache-retention';
import { dropReloadTranscript, touchReloadTranscript } from '@/lib/session-reload-cache';
import { SessionSnapshotSyncTracker } from '@/lib/session-snapshot-sync';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

export interface RetainedSessionScope {
  retainer: SessionCacheRetainer;
  snapshotSync: SessionSnapshotSyncTracker;
}

const owners = new WeakMap<QueryClient, Map<string, RetainedSessionScope>>();

/** Inspect the retained retention/sync scope for a `(QueryClient, connectionScope)` pair. */
export function retainedSessionScope(
  client: QueryClient,
  scope: string,
): RetainedSessionScope | undefined {
  return owners.get(client)?.get(scope);
}

/** Pin the active session, with timed/LRU/byte-bounded retention when it is left. */
export function useSessionCacheRetention(sessionId: string): RetainedSessionScope {
  const client = useQueryClient();
  const { settings, getCurrentSettings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const ownedScope = useMemo(() => {
    let scopes = owners.get(client);
    if (!scopes) {
      scopes = new Map();
      owners.set(client, scopes);
    }
    let retained = scopes.get(scope);
    if (!retained) {
      const snapshotSync = new SessionSnapshotSyncTracker();
      const isCurrentScope = () => connectionScope(getCurrentSettings()) === scope;
      const retainer = new SessionCacheRetainer(
        client,
        () => (isCurrentScope() ? [settings.endpoint, scope] : [scope]),
        SESSION_CACHE_POLICY,
        (id) => {
          snapshotSync.drop(id);
          if (isCurrentScope()) {
            useLiveStore.getState().dropSessionData(id);
          }
          dropReloadTranscript(scope, id);
        },
      );
      retained = { retainer, snapshotSync };
      scopes.set(scope, retained);
    }
    return retained;
  }, [client, getCurrentSettings, scope, settings.endpoint]);
  useEffect(() => {
    if (!sessionId) return;
    ownedScope.retainer.visit(sessionId);
    const touch = () => touchReloadTranscript(scope, sessionId);
    window.addEventListener('pagehide', touch);
    return () => {
      touch();
      ownedScope.retainer.leave(sessionId);
      window.removeEventListener('pagehide', touch);
    };
  }, [ownedScope.retainer, scope, sessionId]);
  return ownedScope;
}
