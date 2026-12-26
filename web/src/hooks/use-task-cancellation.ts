import type { AsyncProcess } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useRepository } from './use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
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
  const { settings } = useConnectionSettings();
  return useCallback(
    async (task: AsyncProcess) => {
      const handle = task.handle ?? task.handle_id ?? task.id;
      const expectedTurns = expectedTurnsForHandle(handle, asyncProcessTurn(task));
      try {
        if (expectedTurns) {
          await repository.cancelTasks(sessionId, [handle], { expectedTurns });
        } else {
          await repository.cancelTasks(sessionId, [handle]);
        }
      } finally {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionObservability(settings.endpoint, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('tasks', settings.endpoint),
          }),
        ]);
      }
    },
    [repository, sessionId, queryClient, settings.endpoint],
  );
}
