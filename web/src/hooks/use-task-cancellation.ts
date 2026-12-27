import type { AsyncProcess } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useConnectionActionOrigin } from './use-connection-action-origin';
import { useRepository } from './use-repository';
import { queryKeys } from '@/lib/query-keys';
import { expectedTurnsForHandle, positiveTaskTurn } from '@/routes/runs-rows';

export function asyncProcessTurn(task: AsyncProcess): number | undefined {
  return positiveTaskTurn(task.turn);
}

export function asyncProcessCancelKey(task: AsyncProcess): string {
  const handle = task.handle ?? task.handle_id ?? task.id;
  const turn = asyncProcessTurn(task);
  return turn !== undefined ? JSON.stringify([handle, turn]) : handle;
}

export function useTaskCancellation(sessionId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();
  return useCallback(
    async (task: AsyncProcess) => {
      const origin = captureOrigin();
      const handle = task.handle ?? task.handle_id ?? task.id;
      const expectedTurns = expectedTurnsForHandle(handle, asyncProcessTurn(task));
      try {
        if (expectedTurns) {
          await repository.cancelTasks(sessionId, [handle], { expectedTurns });
        } else {
          await repository.cancelTasks(sessionId, [handle]);
        }
      } finally {
        const invalidations: Promise<unknown>[] = [
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionObservability(origin.scope, sessionId),
          }),
        ];
        if (canInvalidateEndpointCache(origin)) {
          invalidations.push(
            queryClient.invalidateQueries({
              queryKey: queryKeys.key('tasks', origin.endpoint),
            }),
          );
        }
        await Promise.all(invalidations);
      }
    },
    [repository, sessionId, queryClient, captureOrigin, canInvalidateEndpointCache],
  );
}
