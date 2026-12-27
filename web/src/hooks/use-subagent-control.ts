import type { AsyncProcess } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useConnectionActionOrigin } from './use-connection-action-origin';
import { useRepository } from './use-repository';
import { queryKeys } from '@/lib/query-keys';

export function useSubagentControl(sessionId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();
  return useCallback(
    async (task: AsyncProcess, action: 'pause' | 'resume' | 'restart') => {
      const origin = captureOrigin();
      await repository.controlSubagent(sessionId, task.handle ?? task.handle_id ?? task.id, action);
      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(origin.scope, sessionId),
        }),
      ];
      if (canInvalidateEndpointCache(origin)) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: queryKeys.key('tasks', origin.endpoint) }),
        );
      }
      await Promise.all(invalidations);
    },
    [repository, sessionId, queryClient, captureOrigin, canInvalidateEndpointCache],
  );
}
