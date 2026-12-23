import type { ScienceLog, StudyReportStatus } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** The cache key of one session's science log read. */
export function scienceLogQueryKey(endpoint: string, sessionId: string) {
  return queryKeys.key('science-log', endpoint, sessionId);
}

/** How often the log is re-read while a run's state can change without a log event. */
const LIVE_RUN_REREAD_MS = 10_000;

/**
 * Whether an experiment is running or its run state is unknown. A run that ends,
 * or becomes readable, writes no log entry, so the server's status is re-read
 * until no experiment is in either state.
 */
export function hasLiveExperiment(log: ScienceLog | undefined): boolean {
  if (!log?.in_study) return false;
  return log.entries.some((entry) => {
    if (entry.type !== 'experiment') return false;
    const status = entry.status.trim().toLowerCase();
    return status === 'running' || status === 'unknown';
  });
}

/**
 * The study a session belongs to, or `in_study: false`. Live `science.entry`
 * events merge into this read, and a `science.view` event (a study session
 * published a dashboard) re-reads it (see `lib/streaming/science-log-updates.ts`).
 */
export function useScienceLog(sessionId: string, enabled = true, monitorReport = false) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: scienceLogQueryKey(settings.endpoint, sessionId),
    enabled: Boolean(sessionId) && enabled,
    queryFn: ({ signal }) => repository.scienceLog(sessionId, signal),
    refetchInterval: (query) =>
      monitorReport ? 3000 : hasLiveExperiment(query.state.data) ? LIVE_RUN_REREAD_MS : false,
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
  onOpen?: (path: string) => void,
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const key = scienceLogQueryKey(settings.endpoint, sessionId);
  const [attempt, setAttempt] = useState<{
    session: string;
    started: number;
    before: StudyReportStatus | null | undefined;
    state: 'pending' | 'observed' | 'completed' | 'failed';
    error?: string;
  }>();
  const current = attempt?.session === sessionId ? attempt : undefined;
  const tracking = current?.state === 'pending' || current?.state === 'observed';
  const log = useScienceLog(sessionId, true, tracking);
  const report = log.data?.in_study ? log.data.report : undefined;
  const mutation = useMutation({
    mutationFn: () => repository.writeStudyReport(sessionId),
    onSuccess: (status) => {
      queryClient.setQueryData<ScienceLog>(key, (old) =>
        old?.in_study ? { ...old, report: status } : old,
      );
    },
    // A failed HTTP request may still have started a writer.
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const before = current?.before;
  const advanced = report?.exists && (!before?.exists ||
    report.version !== before.version || report.updated_at !== before.updated_at);
  const finished = Boolean(current && advanced && !report.error && (!report.writing || !report.phase));
  const active = Boolean(report?.writing || tracking);
  if (report?.writing && !tracking) {
    setAttempt({ session: sessionId, started: log.dataUpdatedAt, before: report, state: 'observed' });
  } else if (tracking) {
    if (report?.writing && current.state !== 'observed') {
      setAttempt({ ...current, state: 'observed' });
    } else if (!report?.writing && finished) {
      setAttempt({ ...current, state: 'completed' });
    } else if (!report?.writing && (current.state === 'observed' ||
      (mutation.submittedAt >= current.started && (mutation.isError || mutation.isSuccess)))) {
      setAttempt({
        ...current,
        state: 'failed',
        error: report?.error || mutation.error?.message || t`The writer stopped without saving a new report.`,
      });
    }
  }

  // Both SSE and polling can beat the POST response. Open each revision only once.
  const opened = useRef<string>('');
  useEffect(() => {
    if (!finished || !report) return;
    const revision = `${sessionId}:${report.version}:${report.updated_at}`;
    if (opened.current === revision) return;
    opened.current = revision;
    const endpoint = settings.endpoint;
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessionArtifacts(endpoint, sessionId) });
    if (workspaceId) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFile(endpoint, workspaceId, report.path) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles(endpoint, workspaceId) });
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('comment-threads', endpoint) });
    onOpen?.(report.path);
  }, [finished, onOpen, queryClient, report, sessionId, settings.endpoint, workspaceId]);
  return {
    log,
    active,
    startedAt: report?.writing && report.started_at ? Date.parse(report.started_at) : current?.started,
    error: active ? log.error?.message || mutation.error?.message : current?.error || report?.error,
    start() {
      if (active) return;
      setAttempt({ session: sessionId, started: Date.now(), before: report, state: 'pending' });
      mutation.mutate();
    },
  };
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
