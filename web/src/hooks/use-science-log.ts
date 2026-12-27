import type { ScienceLog, StudyReportStatus } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** The cache key of one session's science log read, scoped to the active connection identity. */
export function scienceLogQueryKey(scope: string, sessionId: string) {
  return queryKeys.key('science-log', scope, sessionId);
}

/** How often the log is re-read while a run's state can change without a log event. */
const LIVE_RUN_REREAD_MS = 10_000;

/** Experiment statuses that no run can change: only a log entry moves them. */
const SETTLED_EXPERIMENT_STATUSES = new Set(['done', 'abandoned', 'superseded', 'deferred']);

/**
 * Whether an experiment is still open to its runs. A run that starts, ends or
 * becomes readable writes no log entry, so a planned, running, unknown or
 * awaiting-verdict status is re-read from the server until every experiment
 * is settled.
 */
export function hasLiveExperiment(log: ScienceLog | undefined): boolean {
  if (!log?.in_study) return false;
  return log.entries.some(
    (entry) =>
      entry.type === 'experiment' &&
      !SETTLED_EXPERIMENT_STATUSES.has(entry.status.trim().toLowerCase()),
  );
}

/**
 * The study a session belongs to, or `in_study: false`. Live `science.entry`
 * events merge into this read, and a `science.view` event (a study session
 * published a dashboard) re-reads it (see `lib/streaming/science-log-updates.ts`).
 */
export function useScienceLog(sessionId: string, enabled = true, monitorReport = false) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: scienceLogQueryKey(scope, sessionId),
    enabled: Boolean(sessionId) && enabled,
    queryFn: ({ signal }) => repository.scienceLog(sessionId, signal),
    refetchInterval: (query) =>
      monitorReport ? 3000 : hasLiveExperiment(query.state.data) ? LIVE_RUN_REREAD_MS : false,
    retry: false,
  });
}

interface ReportWriteAttempt {
  id?: number;
  scope: string;
  session: string;
  started: number;
  before: StudyReportStatus | null | undefined;
  state: 'pending' | 'observed' | 'completed' | 'failed';
  error?: string;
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
  const scope = connectionScope(settings);
  const nextAttemptId = useRef(0);
  const [attempt, setAttempt] = useState<ReportWriteAttempt>();
  const current = attempt?.scope === scope && attempt.session === sessionId ? attempt : undefined;
  const tracking = current?.state === 'pending' || current?.state === 'observed';
  const log = useScienceLog(sessionId, true, tracking);
  const report = log.data?.in_study ? log.data.report : undefined;
  const mutation = useMutation({
    mutationFn: ({
      repository: targetRepository,
      sessionId: targetSessionId,
    }: {
      attemptId: number;
      repository: typeof repository;
      scope: string;
      sessionId: string;
    }) => targetRepository.writeStudyReport(targetSessionId),
    onSuccess: (status, variables) => {
      queryClient.setQueryData<ScienceLog>(
        scienceLogQueryKey(variables.scope, variables.sessionId),
        (old) => (old?.in_study ? { ...old, report: status } : old),
      );
    },
    // A failed HTTP request may still have started a writer.
    onSettled: (_status, _error, variables) =>
      queryClient.invalidateQueries({
        queryKey: scienceLogQueryKey(variables.scope, variables.sessionId),
      }),
  });
  const mutationForCurrent = Boolean(
    current && current.id !== undefined && mutation.variables?.attemptId === current.id,
  );
  const mutationPending = mutationForCurrent && mutation.isPending;
  const mutationError = mutationForCurrent && mutation.isError ? mutation.error : undefined;
  const mutationSettled = mutationForCurrent && (mutation.isError || mutation.isSuccess);
  const before = current?.before;
  const advanced = Boolean(
    report?.exists &&
      (!before?.exists ||
        report.version !== before.version ||
        report.updated_at !== before.updated_at),
  );
  const settledReport = Boolean(current && report && !report.writing && !mutationPending);
  const hasError = Boolean(report?.error || mutationError);
  const savedRevision = Boolean(settledReport && advanced);
  const finished = Boolean(savedRevision && !hasError);
  const active = Boolean(report?.writing || tracking);
  if (report?.writing && !tracking) {
    setAttempt({
      scope,
      session: sessionId,
      started: log.dataUpdatedAt,
      before: report,
      state: 'observed',
    });
  } else if (tracking) {
    if (report?.writing && current.state !== 'observed') {
      setAttempt({ ...current, state: 'observed' });
    } else if (finished) {
      setAttempt({ ...current, state: 'completed' });
    } else if (!report?.writing && !mutationPending && (current.state === 'observed' || mutationSettled)) {
      setAttempt({
        ...current,
        state: 'failed',
        error:
          report?.error ||
          mutationError?.message ||
          t`The writer stopped without saving a new report.`,
      });
    }
  } else if (current?.state === 'completed' && hasError) {
    setAttempt({
      ...current,
      state: 'failed',
      error: report?.error || mutationError?.message || current.error,
    });
  }

  // Refresh file/artifact caches whenever a newer revision is saved on disk (even if
  // post-save cleanup reported an error), so retained access to the saved report reads
  // the new file. Only auto-open on a clean success without errors.
  const refreshed = useRef<string>('');
  const opened = useRef<string>('');
  useEffect(() => {
    if (!savedRevision || !report) return;
    const revision = `${scope}:${sessionId}:${report.version}:${report.updated_at}`;
    if (refreshed.current !== revision) {
      refreshed.current = revision;
      const endpoint = settings.endpoint;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.sessionArtifacts(scope, sessionId),
      });
      if (workspaceId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFile(scope, workspaceId, report.path),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFileBytes(scope, workspaceId, report.path),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('workspace-file-preview', scope, workspaceId, report.path),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('workspace-file-text-probe', scope, workspaceId, report.path),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFiles(endpoint, workspaceId),
        });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.key('comment-threads', endpoint) });
    }
    if (!finished || opened.current === revision) return;
    opened.current = revision;
    onOpen?.(report.path);
  }, [finished, onOpen, queryClient, report, savedRevision, scope, sessionId, settings.endpoint, workspaceId]);
  return {
    log,
    active,
    startedAt: report?.writing && report.started_at ? Date.parse(report.started_at) : current?.started,
    error: active
      ? log.error?.message || mutationError?.message
      : current?.error || report?.error || mutationError?.message,
    start() {
      if (active) return;
      const attemptId = nextAttemptId.current + 1;
      nextAttemptId.current = attemptId;
      setAttempt({
        id: attemptId,
        scope,
        session: sessionId,
        started: Date.now(),
        before: report,
        state: 'pending',
      });
      mutation.mutate({ attemptId, repository, scope, sessionId });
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
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('transform-record', scope, callId),
    enabled: Boolean(callId) && enabled,
    queryFn: ({ signal }) => repository.transformRecord(callId, signal),
    staleTime: Infinity,
    retry: false,
  });
}
