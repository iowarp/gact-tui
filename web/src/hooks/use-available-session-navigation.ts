import { queryKeys } from '@/lib/query-keys';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import {
  connectionCandidateSessions,
  connectionSessionRoute,
  latestConnectionSessionTarget,
} from '@/lib/connection-target';
import { rememberWorkspaceRoute } from '@/lib/workspace-route-memory';

/** Resolve and open a valid primary session without passing through the connection landing. */
export function useAvailableSessionNavigation() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { captureOrigin, canApplyLiveUi, canInvalidateEndpointCache } =
    useConnectionActionOrigin();

  return useCallback(async () => {
    const origin = captureOrigin();
    const [workspaces, sessions] = await Promise.all([
      repository.workspaces(),
      connectionCandidateSessions(repository, ''),
    ]);
    if (canInvalidateEndpointCache(origin)) {
      queryClient.setQueryData(queryKeys.key('workspaces', origin.endpoint), workspaces);
    }
    if (!canApplyLiveUi(origin)) return undefined;

    const target = latestConnectionSessionTarget(workspaces, sessions);
    if (!target) {
      await navigate('/?intent=setup', { replace: true });
      return undefined;
    }

    rememberWorkspaceRoute(origin.endpoint, target.workspace.id, target.session.id, origin.scope);
    await navigate(connectionSessionRoute(target), { replace: true });
    return target;
  }, [canApplyLiveUi, canInvalidateEndpointCache, captureOrigin, navigate, queryClient, repository]);
}
