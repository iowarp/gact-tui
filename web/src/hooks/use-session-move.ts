import type { Session } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { connectionScope } from '@/lib/connection-scope';
import {
  collectKnownSessions,
  getSessionMoveRepair,
  hasSplitManagedChild,
  subscribeSessionMoveRepairs,
} from '@/lib/session-move';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

/**
 * Whether the connected service moves conversations between workspaces
 * (`x_clio_session_move`). Without it the menus offer no Move to.
 */
export function useSessionMoveSupported(): boolean {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const capabilities = useQuery({
    queryKey: queryKeys.key('capabilities', settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.capabilities(signal),
    // A service's capabilities hold for the connection; a menu opening need not ask again.
    staleTime: 5 * 60_000,
  });
  return capabilities.data?.capabilities.x_clio_session_move === true;
}

/** The workspaces a conversation can move to, from the shared workspaces list. */
export function useSessionMoveTargets(enabled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
    enabled,
  });
}

/**
 * Target workspace eligible for explicit user retry after a recoverable
 * `session_move_write_failed` (`restore_unconfirmed`) for this connection and session.
 */
export function useSessionMoveRepairTarget(sessionId: string): string | undefined {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useSyncExternalStore(
    subscribeSessionMoveRepairs,
    () => getSessionMoveRepair(scope, sessionId)?.targetWorkspaceId,
    () => undefined,
  );
}

/**
 * Whether known sessions on this endpoint show an owned managed child in a
 * different workspace than `session` (e.g. after a refresh/reload following an
 * interrupted move).
 */
export function useSessionHasSplitManagedChild(
  session: Pick<Session, 'id' | 'workspace_id'>,
  enabled: boolean,
): boolean {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const liveSessions = useLiveStore((state) => state.entities.sessions);
  return useMemo(() => {
    if (!enabled) return false;
    const known = collectKnownSessions(queryClient, settings.endpoint, liveSessions);
    return hasSplitManagedChild(session, known.values());
  }, [enabled, liveSessions, queryClient, session, settings.endpoint]);
}
