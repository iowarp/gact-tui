import type { StudyReportStatus } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** The cache key of one session's science log read. */
export function scienceLogQueryKey(endpoint: string, sessionId: string) {
  return queryKeys.key('science-log', endpoint, sessionId);
}

/**
 * The study a session belongs to, or `in_study: false`. Live `science.entry`
 * events merge into this read, and a `science.view` event (a study session
 * published a dashboard) re-reads it (see `lib/streaming/science-log-updates.ts`).
 */
export function useScienceLog(sessionId: string, enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: scienceLogQueryKey(settings.endpoint, sessionId),
    enabled: Boolean(sessionId) && enabled,
    queryFn: ({ signal }) => repository.scienceLog(sessionId, signal),
    retry: false,
  });
}

/**
 * Compile and version `studies/<study>/report.md` for a study session, refreshing
 * the science log, workspace file content, and artifact comment target caches.
 */
export function useWriteStudyReport(
  sessionId: string,
  workspaceId?: string,
  options?: { onSuccess?: (status: StudyReportStatus) => void },
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  return useMutation({
    mutationFn: () => repository.writeStudyReport(sessionId),
    onSuccess: (status) => {
      void queryClient.invalidateQueries({
        queryKey: scienceLogQueryKey(settings.endpoint, sessionId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.sessionArtifacts(settings.endpoint, sessionId),
      });
      if (workspaceId && status.path) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFile(settings.endpoint, workspaceId, status.path),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFiles(settings.endpoint, workspaceId),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key(
            'comment-threads',
            settings.endpoint,
            'target',
            workspaceId,
            status.path,
          ),
        });
      }
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('comment-threads', settings.endpoint),
      });
      options?.onSuccess?.(status);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });
}

/**
 * The record of one tool call a study cites: the script it ran, its input and
 * output files with their hashes, and its environment. Read when `enabled`;
 * a settled call's record does not change.
 */
export function useTransformRecord(callId: string, enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('transform-record', settings.endpoint, callId),
    enabled: Boolean(callId) && enabled,
    queryFn: ({ signal }) => repository.transformRecord(callId, signal),
    staleTime: Infinity,
    retry: false,
  });
}
