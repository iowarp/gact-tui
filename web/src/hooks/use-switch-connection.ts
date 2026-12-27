import { queryKeys } from '@/lib/query-keys';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { createRepository, type ConnectionSettings } from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';
import {
  connectionCandidateSessions,
  connectionSessionRoute,
  connectionSessionTargetForRoute,
  latestConnectionSessionTarget,
  type ConnectionSessionTarget,
} from '@/lib/connection-target';
import { recordById } from '@/lib/entities';
import { lastWorkspaceRoute, rememberWorkspaceRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

interface SwitchConnectionOptions {
  navigateToWorkspace?: boolean;
}

export type SwitchConnectionResult =
  | { status: 'applied'; target: ConnectionSessionTarget | undefined }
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
      { navigateToWorkspace = true }: SwitchConnectionOptions = {},
    ): Promise<SwitchConnectionResult> => {
      const generation = beginSwitch();
      const isCurrent = () => isCurrentSwitch(generation);

      try {
        const resolvedConnection = await resolveConnection(connection);
        if (!isCurrent()) return { status: 'superseded' };

        const targetScope = connectionScope(resolvedConnection);
        const repository = createRepository(resolvedConnection);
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
        return { status: 'applied', target };
      } catch (error) {
        if (!isCurrent()) return { status: 'superseded' };
        throw error;
      }
    },
    [beginSwitch, connect, isCurrentSwitch, navigate, queryClient, resolveConnection],
  );
}
