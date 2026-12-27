import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { isScheduledTask, type RunRow } from '@/routes/runs-rows';
import { replyFailureActionLabels } from './reply-failure';
import { t } from '@lingui/core/macro';

export type RetryableRun = Pick<
  RunRow,
  'state' | 'ownerSessionId' | 'targetSessionId' | 'handleId' | 'label' | 'task'
>;

/**
 * Retry for a failed run its server can start again: a button under a run's
 * state line, or the row's retry icon among hover actions (a job card). Running
 * in the context box lists only live runs, so a failed run is retried from its
 * record or the card in the transcript.
 */
export function RunRetry({
  row,
  look = 'button',
}: {
  row: RetryableRun;
  look?: 'button' | 'icon';
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const {
    scope: connectionOriginScope,
    endpoint,
    captureOrigin,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  const sessionId = row.ownerSessionId ?? row.targetSessionId ?? '';
  const retry = useMutation({
    onMutate: captureOrigin,
    mutationFn: () => repository.controlSubagent(sessionId, row.handleId, 'restart'),
    onSuccess: async (_result, _variables, origin) => {
      const targetScope = origin?.scope ?? connectionOriginScope;
      const targetEndpoint = origin?.endpoint ?? endpoint;
      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(targetScope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('tasks', targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('run-snapshot', targetEndpoint, targetScope),
        }),
      ];
      if (canInvalidateEndpointCache(origin)) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('run-snapshot', targetEndpoint),
          }),
        );
      }
      await Promise.all(invalidations);
    },
    onError: (error) => toast.error(t`Could not retry ${row.label}: ${error.message}`),
  });
  const actionLabels = replyFailureActionLabels(isScheduledTask(row.task));
  if (row.state !== 'failed' || !sessionId || !row.task?.supported_actions.includes('restart'))
    return null;
  if (look === 'icon')
    return (
      <IconButton
        disabled={retry.isPending}
        icon={<RetryIcon aria-hidden="true" />}
        label={retry.isPending ? actionLabels.busyLabel : actionLabels.label}
        onClick={() => retry.mutate()}
        size="sm"
      />
    );
  return (
    <Button
      className="mt-1 ml-6 justify-self-start"
      disabled={retry.isPending}
      onClick={() => retry.mutate()}
      size="compact"
      variant="outline"
    >
      {retry.isPending ? actionLabels.busyLabel : actionLabels.label}
    </Button>
  );
}
