import { queryKeys } from '@/lib/query-keys';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createRepository,
  isIncompleteSignInCleanupError,
  warnIncompleteSignInCleanup,
  type ConnectionSettings,
} from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';
import {
  connectionCandidateSessions,
  connectionSessionRoute,
  connectionSessionTargetForRoute,
  latestConnectionSessionTarget,
  type ConnectionSessionTarget,
} from '@/lib/connection-target';
import { recordById } from '@/lib/entities';
import { assertServiceOpenable } from '@/lib/service-open-gate';
import { lastWorkspaceRoute, rememberWorkspaceRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

interface SwitchConnectionOptions {
  navigateToWorkspace?: boolean;
  /** Verify endpoint compatibility via `assertServiceOpenable` before reading workspaces. */
  assertOpenable?: boolean;
  /** Optional switch generation already claimed at the start of user intent. */
  switchGeneration?: number;
}

export type SwitchConnectionResult =
  | {
      status: 'applied';
      connection: ConnectionSettings;
      target: ConnectionSessionTarget | undefined;
    }
  | { status: 'superseded' };

/**
 * Switch services only after resolving state that belongs to the destination
 * connection, coordinating across hook instances so a superseded attempt cannot
 * displace a newer switch, publish stale snapshots/routes, or emit stale feedback.
 */
export function useSwitchConnection() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { beginSwitch, connect, isCurrentSwitch, resolveConnection } = useConnectionSettings();

  return useCallback(
    async (
      connection: ConnectionSettings,
      {
        navigateToWorkspace = true,
        assertOpenable = false,
        switchGeneration,
      }: SwitchConnectionOptions = {},
    ): Promise<SwitchConnectionResult> => {
      const generation = switchGeneration ?? beginSwitch();
      const isCurrent = () => isCurrentSwitch(generation);
      if (!isCurrent()) return { status: 'superseded' };
      let resolvedConnection: ConnectionSettings | undefined;

      try {
        resolvedConnection = await resolveConnection(connection);
        if (!isCurrent()) return { status: 'superseded' };

        const targetScope = connectionScope(resolvedConnection);
        const repository = createRepository(resolvedConnection);
        if (assertOpenable) {
          await assertServiceOpenable(repository, resolvedConnection.endpoint);
          if (!isCurrent()) return { status: 'superseded' };
        }
        const rememberedRoute = lastWorkspaceRoute(resolvedConnection.endpoint, targetScope);
        const [workspaces, sessions] = await Promise.all([
          repository.workspaces(),
          connectionCandidateSessions(repository, rememberedRoute),
        ]);
        if (!isCurrent()) return { status: 'superseded' };

        const target =
          connectionSessionTargetForRoute(rememberedRoute, workspaces, sessions) ??
          latestConnectionSessionTarget(workspaces, sessions);

        const connected = await connect(resolvedConnection, { switchGeneration: generation });
        if (!connected || !isCurrent()) return { status: 'superseded' };

        const liveStore = useLiveStore.getState();
        liveStore.reset();
        liveStore.replaceSnapshots({
          sessions: recordById(sessions),
          workspaces: recordById(workspaces),
        });

        queryClient.setQueryData(
          queryKeys.key('workspaces', resolvedConnection.endpoint),
          workspaces,
        );
        if (target) {
          rememberWorkspaceRoute(
            resolvedConnection.endpoint,
            target.workspace.id,
            target.session.id,
            targetScope,
          );
        }

        if (navigateToWorkspace) {
          await navigate(target ? connectionSessionRoute(target) : '/?intent=setup');
          if (!isCurrent()) return { status: 'superseded' };
        }
        return { status: 'applied', connection: resolvedConnection, target };
      } catch (error) {
        if (!isCurrent()) {
          if (isIncompleteSignInCleanupError(error)) {
            warnIncompleteSignInCleanup(resolvedConnection ?? connection, error);
          }
          return { status: 'superseded' };
        }
        throw error;
      }
    },
    [beginSwitch, connect, isCurrentSwitch, navigate, queryClient, resolveConnection],
  );
}
