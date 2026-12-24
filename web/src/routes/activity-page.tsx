import type {
  ActiveSessionActivity,
  ComputeJob,
  LiveViewActivity,
  ScheduledTurn,
  TaskSnapshot,
} from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActivityIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  EyeIcon,
  Loader2Icon,
  MessageSquareTextIcon,
  SquareIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ComputeJobDetail, ComputeJobRow } from '@/components/clio/compute-job-components';
import { isComputeJobActive } from '@/lib/compute-job-helpers';
import { HeaderIconButton } from '@/components/clio/primitives/icon-button';
import { RefreshIcon } from '@/lib/icon-vocabulary';
import { StateView } from '@/components/clio/primitives/state-view';
import { RunStatusMark } from '@/components/clio/run-list-row';
import {
  RUNNING_STATES,
  WAITING_USER_STATES,
  elapsedSince,
  runConversationHref,
  runKindName,
  runStateLabel,
} from '@/components/clio/run-presentation';
import { RunTab } from '@/components/clio/run-tab';
import { RunsNavigation } from '@/components/clio/runs-navigation';
import { useNow } from '@/hooks/use-now';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { formatDuration } from '@/lib/format';
import { jobFromTask } from '@/lib/job-snapshot';
import { formatDateTime } from '@/lib/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { returnRouteFromState, workspaceIdFromRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { buildRows, fetchAllActiveTasks, type RunRow } from '@/routes/runs-rows';

const ACTIVITY_POLL_MS = 3_000;
const ACTIVITY_LARGE_ACTIVE_POLL_MS = 5_000;
const ACTIVITY_SINGLE_PAGE_LIMIT = 200;
const RUNNING_SET = new Set<string>(RUNNING_STATES);
const WAITING_SET = new Set<string>(WAITING_USER_STATES);

type SelectedDetail =
  | { kind: 'run'; handle: string }
  | { kind: 'job'; operationId: string }
  | null;

type ConfirmStop =
  | { kind: 'run'; row: RunRow }
  | { kind: 'session'; session: ActiveSessionActivity }
  | { kind: 'view'; view: LiveViewActivity }
  | null;

function isRunActive(row: RunRow): boolean {
  return RUNNING_SET.has(row.state);
}

function isRunWaiting(row: RunRow): boolean {
  return WAITING_SET.has(row.state);
}

function pickFresherTask(a: TaskSnapshot, b: TaskSnapshot): TaskSnapshot {
  const ta = Date.parse(a.updated_at);
  const tb = Date.parse(b.updated_at);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return tb > ta ? b : a;
  }
  if (Boolean(a.terminal_at) !== Boolean(b.terminal_at)) {
    return b.terminal_at ? b : a;
  }
  return a;
}

const EMPTY_TASKS: readonly TaskSnapshot[] = [];

function mergeActivityTasks(
  ...lists: ReadonlyArray<readonly TaskSnapshot[] | undefined>
): TaskSnapshot[] {
  const byHandle = new Map<string, TaskSnapshot>();
  for (const list of lists) {
    for (const task of list ?? []) {
      const existing = byHandle.get(task.handle);
      byHandle.set(task.handle, existing ? pickFresherTask(existing, task) : task);
    }
  }
  return [...byHandle.values()];
}

function conversationRoute(workspaceId: string, sessionId: string): string | null {
  if (!workspaceId || !sessionId) return null;
  return `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
}

function ActivityRunRow({
  row,
  sessionTitle,
  now,
  selected,
  onSelect,
  onRequestStop,
  stopping,
}: {
  row: RunRow;
  sessionTitle?: string;
  now: number;
  selected: boolean;
  onSelect: () => void;
  onRequestStop: () => void;
  stopping: boolean;
}) {
  const active = isRunActive(row);
  const waiting = isRunWaiting(row);
  const elapsed = elapsedSince(row.createdAt, now);
  const stateWord = runStateLabel(row, Boolean(row.cancelRequested));
  const kindWord = runKindName(row.taskKind ?? '');
  const ownerSession = row.ownerSessionId ?? row.targetSessionId;
  const canStop = active && Boolean(row.handleId && ownerSession);
  const conversationHref = waiting ? runConversationHref(row) : undefined;

  return (
    <div
      className={cn(
        'group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:bg-hover',
        waiting && !selected && 'border-warning/30 bg-warning/5 hover:bg-warning/10',
        selected && 'border-border bg-accent/50',
      )}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <div className="flex min-w-[10rem] flex-1 items-center gap-2.5">
          <RunStatusMark
            cancelRequested={Boolean(row.cancelRequested)}
            className="size-3.5 shrink-0"
            row={row}
          />
          <span className="min-w-0 truncate text-ui font-medium text-foreground">
            {row.label}
          </span>
        </div>
        {kindWord ? (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
            {kindWord}
          </span>
        ) : null}
        <span
          className={cn(
            'shrink-0 text-meta font-medium',
            active
              ? 'text-accent-foreground'
              : waiting
                ? 'text-warning'
                : row.state === 'failed'
                  ? 'text-destructive-text'
                  : 'text-muted-foreground',
          )}
        >
          {stateWord}
        </span>
        {waiting && conversationHref ? (
          <Button
            asChild
            className="shrink-0 cursor-pointer"
            onClick={(event) => event.stopPropagation()}
            size="xs"
            variant="outline"
          >
            <Link to={conversationHref}>
              {row.state === 'waiting_user' ? t`Answer` : t`Review`}
            </Link>
          </Button>
        ) : null}
        {canStop ? (
          <Button
            className="cursor-pointer gap-1 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
            disabled={stopping || Boolean(row.cancelRequested)}
            onClick={(event) => {
              event.stopPropagation();
              onRequestStop();
            }}
            size="xs"
            type="button"
            variant="ghost"
          >
            {stopping ? (
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
            ) : (
              <SquareIcon aria-hidden="true" className="size-3" />
            )}
            <span>{t`Stop`}</span>
          </Button>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-caption text-muted-foreground">
        {sessionTitle ? <span className="truncate">{sessionTitle}</span> : null}
        {elapsed ? <span className="tabular-nums">{elapsed}</span> : null}
        {row.statusDetail ? <span className="truncate">{row.statusDetail}</span> : null}
      </div>
    </div>
  );
}

function ActiveSessionRow({
  session,
  now,
  onOpen,
  onRequestStop,
  stopping,
}: {
  session: ActiveSessionActivity;
  now: number;
  onOpen: () => void;
  onRequestStop: () => void;
  stopping: boolean;
}) {
  const startedMs = Date.parse(session.started_at);
  const elapsed =
    Number.isFinite(startedMs) && now >= startedMs ? formatDuration(now - startedMs) : null;
  const title = session.session_title || t`Untitled conversation`;
  const waiting = WAITING_SET.has(session.state);
  const waitingState: RunRow['state'] =
    session.state === 'waiting_permission' ? 'waiting_permission' : 'waiting_user';
  const conversationHref = waiting
    ? conversationRoute(session.workspace_id, session.session_id)
    : null;

  return (
    <div
      className={cn(
        'group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:bg-hover',
        waiting && 'border-warning/30 bg-warning/5 hover:bg-warning/10',
      )}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <div className="flex min-w-[10rem] flex-1 items-center gap-2.5">
          <RunStatusMark
            cancelRequested={false}
            className="size-3.5 shrink-0"
            row={{ state: waiting ? waitingState : 'running' }}
          />
          <span className="min-w-0 truncate text-ui font-medium text-foreground">{title}</span>
        </div>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
          {t`Conversation`}
        </span>
        <span
          className={cn(
            'shrink-0 text-meta font-medium',
            waiting ? 'text-warning' : 'text-accent-foreground',
          )}
        >
          {waiting
            ? waitingState === 'waiting_permission'
              ? t`Waiting for approval`
              : t`Waiting for you`
            : t`Replying`}
        </span>
        {waiting && conversationHref ? (
          <Button
            asChild
            className="shrink-0 cursor-pointer"
            onClick={(event) => event.stopPropagation()}
            size="xs"
            variant="outline"
          >
            <Link to={conversationHref}>
              {waitingState === 'waiting_permission' ? t`Review` : t`Answer`}
            </Link>
          </Button>
        ) : (
          <Button
            className="cursor-pointer gap-1 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
            disabled={stopping}
            onClick={(event) => {
              event.stopPropagation();
              onRequestStop();
            }}
            size="xs"
            type="button"
            variant="ghost"
          >
            {stopping ? (
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
            ) : (
              <SquareIcon aria-hidden="true" className="size-3" />
            )}
            <span>{t`Stop`}</span>
          </Button>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-caption text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <MessageSquareTextIcon aria-hidden="true" className="size-3" />
          <span>{title}</span>
        </span>
        {elapsed ? <span className="tabular-nums">{elapsed}</span> : null}
        {!waiting && session.has_children ? (
          <span>
            {session.child_count === 1
              ? t`1 background task running`
              : t`${session.child_count} background tasks running`}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function LiveViewRow({
  view,
  now,
  onOpen,
  onRequestStop,
  stopping,
}: {
  view: LiveViewActivity;
  now: number;
  onOpen: () => void;
  onRequestStop: () => void;
  stopping: boolean;
}) {
  const createdMs = Date.parse(view.created_at);
  const elapsed =
    Number.isFinite(createdMs) && now >= createdMs ? formatDuration(now - createdMs) : null;
  const conversationLabel = view.session_title || t`Untitled conversation`;

  return (
    <div
      className="group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:bg-hover"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <EyeIcon aria-hidden="true" className="size-3.5 shrink-0 text-accent-foreground" />
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">
          {view.label}
        </span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
          {t`Live view`}
        </span>
        <span className="shrink-0 text-meta font-medium text-accent-foreground">{t`Open`}</span>
        <Button
          className="cursor-pointer gap-1 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
          disabled={stopping}
          onClick={(event) => {
            event.stopPropagation();
            onRequestStop();
          }}
          size="xs"
          type="button"
          variant="ghost"
        >
          {stopping ? (
            <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
          ) : (
            <SquareIcon aria-hidden="true" className="size-3" />
          )}
          <span>{t`Stop`}</span>
        </Button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-caption text-muted-foreground">
        <span className="truncate">{conversationLabel}</span>
        {elapsed ? <span className="tabular-nums">{elapsed}</span> : null}
      </div>
    </div>
  );
}

function UpcomingScheduleRow({
  schedule,
  onOpenAutomations,
}: {
  schedule: ScheduledTurn;
  onOpenAutomations: () => void;
}) {
  const title = schedule.question.trim() || t`Scheduled turn`;
  const conversationLabel = schedule.session_title || t`Untitled conversation`;
  const nextAt = schedule.next_fire_at ? formatDateTime(schedule.next_fire_at) : null;

  return (
    <div
      className="group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:bg-hover"
      onClick={onOpenAutomations}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpenAutomations();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <CalendarClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">{title}</span>
        <span className="shrink-0 text-meta text-muted-foreground">{t`Scheduled`}</span>
        <span className="inline-flex shrink-0 items-center gap-1 text-caption text-primary">
          <span>{t`Automations`}</span>
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-caption text-muted-foreground">
        <span className="truncate">{conversationLabel}</span>
        {nextAt ? <span>{t`Next: ${nextAt}`}</span> : null}
      </div>
    </div>
  );
}

export function ActivityPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const now = useNow(true);
  const workspaceId =
    workspaceIdFromRoute(returnRouteFromState(location.state, settings.endpoint)) ?? '';

  const [selected, setSelected] = useState<SelectedDetail>(null);
  const [recentExpanded, setRecentExpanded] = useState(false);
  const [confirmStop, setConfirmStop] = useState<ConfirmStop>(null);
  const continuationScopeKey = `${settings.endpoint}:${scope}`;
  const [continuation, setContinuation] = useState<{
    scopeKey: string;
    baseCursor: string | null;
    tasks: TaskSnapshot[];
    cursor: string | null;
    exhausted: boolean;
    loading: boolean;
    error: boolean;
  }>({
    scopeKey: continuationScopeKey,
    baseCursor: null,
    tasks: [],
    cursor: null,
    exhausted: false,
    loading: false,
    error: false,
  });
  const continuationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      continuationAbortRef.current?.abort();
      continuationAbortRef.current = null;
    };
  }, [continuationScopeKey]);

  const activityQuery = useQuery({
    queryKey: queryKeys.key('activity-snapshot', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.activitySnapshot(signal),
    refetchInterval: ACTIVITY_POLL_MS,
  });

  const tasksQuery = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'activity-all'),
    queryFn: ({ signal }) => repository.queryTasks({ limit: 200, order: 'newest' }, signal),
    refetchInterval: ACTIVITY_POLL_MS,
  });

  const activeTasksQuery = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'activity-active'),
    queryFn: ({ signal }) => fetchAllActiveTasks(repository, signal),
    refetchInterval: (query) =>
      (query.state.data?.tasks.length ?? 0) > ACTIVITY_SINGLE_PAGE_LIMIT
        ? ACTIVITY_LARGE_ACTIVE_POLL_MS
        : ACTIVITY_POLL_MS,
  });

  const baseActiveCursor = activeTasksQuery.data?.cursor ?? null;
  const continuationMatchesBase =
    continuation.scopeKey === continuationScopeKey &&
    baseActiveCursor !== null &&
    continuation.baseCursor === baseActiveCursor;
  const extraActiveTasks = continuationMatchesBase ? continuation.tasks : EMPTY_TASKS;
  const continuationLoading =
    continuation.scopeKey === continuationScopeKey && continuation.loading;
  const continuationError =
    continuation.scopeKey === continuationScopeKey && continuation.error;
  const remainingActiveCursor =
    baseActiveCursor === null
      ? null
      : !continuationMatchesBase
        ? baseActiveCursor
        : continuation.exhausted
          ? null
          : (continuation.cursor ?? baseActiveCursor);
  const hasMoreActiveTasks = Boolean(remainingActiveCursor);
  const activeTasksTotal = activeTasksQuery.data?.total ?? null;
  const loadedActiveTaskCount = useMemo(() => {
    const handles = new Set<string>();
    for (const task of activeTasksQuery.data?.tasks ?? []) handles.add(task.handle);
    for (const task of extraActiveTasks) handles.add(task.handle);
    return handles.size;
  }, [activeTasksQuery.data?.tasks, extraActiveTasks]);

  const handleLoadMoreActiveTasks = async () => {
    if (!remainingActiveCursor || !baseActiveCursor || continuationLoading) return;
    continuationAbortRef.current?.abort();
    const controller = new AbortController();
    continuationAbortRef.current = controller;
    const startCursor = remainingActiveCursor;
    const snapshotBaseCursor = baseActiveCursor;
    setContinuation((prev) => ({
      ...prev,
      scopeKey: continuationScopeKey,
      baseCursor: snapshotBaseCursor,
      loading: true,
      error: false,
    }));
    try {
      const nextPage = await fetchAllActiveTasks(repository, controller.signal, {
        cursor: startCursor,
      });
      if (controller.signal.aborted) return;
      setContinuation((prev) => {
        const sameBase =
          prev.scopeKey === continuationScopeKey && prev.baseCursor === snapshotBaseCursor;
        const existing = sameBase ? prev.tasks : [];
        const byHandle = new Map(existing.map((task) => [task.handle, task]));
        for (const task of nextPage.tasks) {
          const current = byHandle.get(task.handle);
          byHandle.set(task.handle, current ? pickFresherTask(current, task) : task);
        }
        return {
          scopeKey: continuationScopeKey,
          baseCursor: snapshotBaseCursor,
          tasks: [...byHandle.values()],
          cursor: nextPage.cursor,
          exhausted: nextPage.cursor === null,
          loading: false,
          error: false,
        };
      });
    } catch {
      if (controller.signal.aborted) return;
      setContinuation((prev) => ({
        ...prev,
        loading: false,
        error: true,
      }));
    }
  };

  const sessionsQuery = useQuery({
    queryKey: queryKeys.key('session-pages', settings.endpoint, scope, 'activity-sessions'),
    queryFn: async ({ signal }) => (await repository.sessionPage({ limit: 200 }, signal)).sessions,
    staleTime: 15_000,
  });

  const mergedTasks = useMemo(
    () => mergeActivityTasks(activeTasksQuery.data?.tasks, extraActiveTasks, tasksQuery.data?.tasks),
    [activeTasksQuery.data?.tasks, extraActiveTasks, tasksQuery.data?.tasks],
  );

  const missingSessionIds = useMemo(() => {
    const known = new Set((sessionsQuery.data ?? []).map((session) => session.id));
    const missing = new Set<string>();
    for (const task of mergedTasks) {
      const sid = task.owner.session_id;
      if (sid && !known.has(sid)) missing.add(sid);
    }
    return [...missing].sort();
  }, [mergedTasks, sessionsQuery.data]);

  const missingSessionsQuery = useQuery({
    queryKey: queryKeys.key(
      'session-pages',
      settings.endpoint,
      scope,
      'activity-missing-sessions',
      missingSessionIds.join(','),
    ),
    queryFn: ({ signal }) => repository.sessionsById(missingSessionIds, signal),
    enabled: !sessionsQuery.isPending && missingSessionIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const allSessions = useMemo(() => {
    const base = sessionsQuery.data ?? [];
    const extra = missingSessionsQuery.data ?? [];
    if (extra.length === 0) return base;
    const byId = new Map(base.map((session) => [session.id, session]));
    for (const session of extra) byId.set(session.id, session);
    return [...byId.values()];
  }, [sessionsQuery.data, missingSessionsQuery.data]);

  const workspacesQuery = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.workspaces(signal),
    staleTime: 30_000,
  });

  const recordedJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'recorded'),
    queryFn: ({ signal }) => repository.computeJobs({ live: false }, signal),
    refetchInterval: ACTIVITY_POLL_MS,
  });

  const liveJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'live'),
    queryFn: ({ signal }) => repository.computeJobs({ live: true, timeoutS: 10 }, signal),
    refetchInterval: 15_000,
    retry: false,
  });

  const schedulesQuery = useQuery({
    queryKey: queryKeys.key('scheduled-turns', settings.endpoint, scope, 'all'),
    queryFn: ({ signal }) => repository.allScheduledTurns(signal),
    staleTime: 15_000,
  });

  const cancelTaskMutation = useMutation({
    mutationFn: ({ sessionId, handle }: { sessionId: string; handle: string }) =>
      repository.cancelTasks(sessionId, [handle]),
    onSuccess: () => {
      setConfirmStop(null);
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['activity-snapshot'] });
    },
  });

  const cancelSessionMutation = useMutation({
    mutationFn: ({ sessionId, children }: { sessionId: string; children: 'keep' | 'stop' }) =>
      repository.cancelSession(sessionId, undefined, children),
    onSuccess: () => {
      setConfirmStop(null);
      void queryClient.invalidateQueries({ queryKey: ['activity-snapshot'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const closeViewMutation = useMutation({
    mutationFn: (view: LiveViewActivity) =>
      repository.closeMcpApp({
        sessionId: view.session_id,
        appInstanceId: view.app_instance_id,
        dataRef: view.data_ref,
      }),
    onSuccess: () => {
      setConfirmStop(null);
      void queryClient.invalidateQueries({ queryKey: ['activity-snapshot'] });
    },
  });

  const allJobs: ComputeJob[] = useMemo(() => {
    const live = liveJobsQuery.data?.jobs;
    if (live && live.length > 0) return live;
    return recordedJobsQuery.data?.jobs ?? [];
  }, [liveJobsQuery.data?.jobs, recordedJobsQuery.data?.jobs]);

  const jobHandles = useMemo(() => {
    const handles = new Set<string>();
    for (const job of allJobs) {
      if (job.handle) handles.add(job.handle);
    }
    return handles;
  }, [allJobs]);

  const allRows = useMemo(() => {
    const workspaces = workspacesQuery.data ?? [];
    return buildRows(mergedTasks, allSessions, workspaces);
  }, [mergedTasks, allSessions, workspacesQuery.data]);

  const sessionTitlesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const session of allSessions) {
      if (session.title) map.set(session.id, session.title);
    }
    return map;
  }, [allSessions]);

  // Exclude cluster-job tasks that are already represented as ComputeJobRow.
  const nonJobRows = useMemo(
    () =>
      allRows.filter((row) => {
        if (row.handleId && jobHandles.has(row.handleId)) return false;
        if (row.task && jobFromTask(row.task)) return false;
        return true;
      }),
    [allRows, jobHandles],
  );

  const waitingRuns = useMemo(() => nonJobRows.filter(isRunWaiting), [nonJobRows]);
  const activeRuns = useMemo(() => nonJobRows.filter(isRunActive), [nonJobRows]);
  const recentRuns = useMemo(
    () => nonJobRows.filter((row) => !isRunActive(row) && !isRunWaiting(row)).slice(0, 30),
    [nonJobRows],
  );

  const activeJobs = useMemo(() => allJobs.filter(isComputeJobActive), [allJobs]);
  const recentJobs = useMemo(() => allJobs.filter((job) => !isComputeJobActive(job)), [allJobs]);

  // Deduplicate active_sessions that already appear as an active or waiting Session/Subagent task.
  const activeSessionIdsWithTask = useMemo(() => {
    const ids = new Set<string>();
    for (const row of [...activeRuns, ...waitingRuns]) {
      if (row.taskKind === 'Session') {
        const sid = row.ownerSessionId ?? row.targetSessionId;
        if (sid) ids.add(sid);
      } else if (row.taskKind === 'Subagent' && row.targetSessionId) {
        ids.add(row.targetSessionId);
      }
    }
    return ids;
  }, [activeRuns, waitingRuns]);

  const deduplicatedSessions = useMemo(
    () =>
      (activityQuery.data?.active_sessions ?? []).filter(
        (item) => !activeSessionIdsWithTask.has(item.session_id),
      ),
    [activityQuery.data?.active_sessions, activeSessionIdsWithTask],
  );

  const waitingSessions = useMemo(
    () => deduplicatedSessions.filter((item) => WAITING_SET.has(item.state)),
    [deduplicatedSessions],
  );

  const activeSessions = useMemo(
    () => deduplicatedSessions.filter((item) => !WAITING_SET.has(item.state)),
    [deduplicatedSessions],
  );

  const liveViews = activityQuery.data?.live_views ?? [];

  const upcomingSchedules = useMemo(() => {
    const items = schedulesQuery.data?.schedules ?? [];
    return items
      .filter((item) => item.enabled && !item.session_archived)
      .sort((a, b) => {
        const ta = a.next_fire_at ? Date.parse(a.next_fire_at) : Number.MAX_SAFE_INTEGER;
        const tb = b.next_fire_at ? Date.parse(b.next_fire_at) : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
  }, [schedulesQuery.data?.schedules]);

  const waitingCount = waitingSessions.length + waitingRuns.length;
  const runningCount =
    activeSessions.length + activeRuns.length + activeJobs.length + liveViews.length;
  const recentCount = recentRuns.length + recentJobs.length;

  const selectedRun = useMemo(() => {
    if (selected?.kind !== 'run') return null;
    return allRows.find((row) => row.handleId === selected.handle) ?? null;
  }, [allRows, selected]);

  const selectedJob = useMemo(() => {
    if (selected?.kind !== 'job') return null;
    return allJobs.find((job) => job.operation_id === selected.operationId) ?? null;
  }, [allJobs, selected]);

  const hasDetail = Boolean(selectedRun || selectedJob);

  const refreshAll = () => {
    continuationAbortRef.current?.abort();
    continuationAbortRef.current = null;
    setContinuation({
      scopeKey: continuationScopeKey,
      baseCursor: null,
      tasks: [],
      cursor: null,
      exhausted: false,
      loading: false,
      error: false,
    });
    void queryClient.invalidateQueries({ queryKey: ['activity-snapshot'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['session-pages'] });
    void queryClient.invalidateQueries({ queryKey: ['compute-jobs'] });
    void queryClient.invalidateQueries({ queryKey: ['scheduled-turns'] });
  };

  const openScheduleAutomations = (schedule: ScheduledTurn) => {
    const href = conversationRoute(schedule.workspace_id ?? '', schedule.session_id);
    if (!href) return;
    void navigate(href, {
      state: {
        globalSearchResource: {
          scope: 'session',
          request: { kind: 'automations', scheduleId: schedule.id },
        },
      },
    });
  };

  const handleStopRunClick = (row: RunRow) => {
    const ownerSession = row.ownerSessionId ?? row.targetSessionId;
    if (!row.handleId || !ownerSession) return;
    setConfirmStop({ kind: 'run', row });
  };

  const handleStopSessionClick = (session: ActiveSessionActivity) => {
    if (session.has_children) {
      setConfirmStop({ kind: 'session', session });
    } else {
      cancelSessionMutation.mutate({ sessionId: session.session_id, children: 'keep' });
    }
  };

  const handleStopViewClick = (view: LiveViewActivity) => {
    if (view.has_service) {
      setConfirmStop({ kind: 'view', view });
    } else {
      closeViewMutation.mutate(view);
    }
  };

  const isLoadingInitial =
    activityQuery.isPending &&
    tasksQuery.isPending &&
    activeTasksQuery.isPending &&
    recordedJobsQuery.isPending;

  return (
    <ClioAppShell
      contextBar={
        <h1 className="flex min-w-0 items-center gap-2 text-ui font-semibold whitespace-nowrap text-foreground">
          <ActivityIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{t`Activity`}</span>
          {waitingCount > 0 || hasMoreActiveTasks ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-caption font-medium text-warning tabular-nums">
              <span>{t`Needs you`}</span>
              <span>{hasMoreActiveTasks ? `${waitingCount}+` : waitingCount}</span>
            </span>
          ) : null}
          {runningCount > 0 ? (
            <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-caption font-medium text-accent-foreground tabular-nums">
              {hasMoreActiveTasks ? `${runningCount}+` : runningCount}
            </span>
          ) : null}
        </h1>
      }
      navigation={<RunsNavigation workspaceId={workspaceId} />}
      statusStrip={null}
      toolbarActions={
        <HeaderIconButton
          icon={<RefreshIcon />}
          label={t`Refresh activity`}
          onClick={refreshAll}
        />
      }
      workbench={null}
    >
      <div
        className={cn(
          'grid h-full min-h-0 flex-1 grid-cols-1 overflow-hidden',
          hasDetail && 'lg:grid-cols-[minmax(0,1fr)_minmax(360px,480px)]',
        )}
      >
        <div
          className={cn(
            'min-h-0 overflow-y-auto px-3 py-4 sm:px-6',
            hasDetail && 'hidden lg:block lg:border-r',
          )}
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-6">
            {isLoadingInitial ? (
              <StateView kind="loading" size="viewer" title={t`Loading activity`} />
            ) : (
              <>
                {hasMoreActiveTasks ? (
                  <div
                    className="flex flex-col items-start gap-3 rounded-md border border-warning/30 bg-warning/5 px-3.5 py-2.5 text-ui sm:flex-row sm:items-center sm:justify-between"
                    role="status"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5 sm:flex-1">
                      <span className="font-medium text-foreground">
                        {activeTasksTotal !== null && activeTasksTotal > loadedActiveTaskCount
                          ? t`Showing ${ph({ loaded: loadedActiveTaskCount })} of ${ph({ total: activeTasksTotal })} active tasks.`
                          : t`Showing the first ${ph({ loaded: loadedActiveTaskCount })} active tasks.`}
                      </span>
                      <span className="text-caption text-muted-foreground">
                        {continuationError
                          ? t`Could not load more active tasks. Try again.`
                          : t`More active work remains, so Needs you counts may be incomplete.`}
                      </span>
                    </div>
                    <Button
                      className="shrink-0 cursor-pointer gap-1.5"
                      disabled={continuationLoading}
                      onClick={() => void handleLoadMoreActiveTasks()}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      {continuationLoading ? (
                        <>
                          <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                          <span>{t`Loading more...`}</span>
                        </>
                      ) : (
                        <span>{t`Load more tasks`}</span>
                      )}
                    </Button>
                  </div>
                ) : null}

                {waitingCount > 0 ? (
                  <section aria-label={t`Needs you`} className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <h2 className="font-heading text-h3 font-semibold text-foreground">
                        {t`Needs you`}
                      </h2>
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-caption font-medium text-warning tabular-nums">
                        {hasMoreActiveTasks ? `${waitingCount}+` : waitingCount}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {waitingSessions.map((session) => (
                        <ActiveSessionRow
                          key={`waiting-session:${session.session_id}`}
                          now={now}
                          onOpen={() => {
                            const href = conversationRoute(session.workspace_id, session.session_id);
                            if (href) void navigate(href);
                          }}
                          onRequestStop={() => handleStopSessionClick(session)}
                          session={session}
                          stopping={
                            cancelSessionMutation.isPending &&
                            cancelSessionMutation.variables?.sessionId === session.session_id
                          }
                        />
                      ))}

                      {waitingRuns.map((row) => {
                        const sid = row.targetSessionId ?? row.ownerSessionId;
                        return (
                          <ActivityRunRow
                            key={`waiting-run:${row.handleId}`}
                            now={now}
                            onRequestStop={() => handleStopRunClick(row)}
                            onSelect={() => {
                              if (row.handleId) {
                                setSelected({ kind: 'run', handle: row.handleId });
                              } else {
                                const href = runConversationHref(row);
                                if (href) void navigate(href);
                              }
                            }}
                            row={row}
                            selected={selected?.kind === 'run' && selected.handle === row.handleId}
                            sessionTitle={sid ? sessionTitlesById.get(sid) : undefined}
                            stopping={
                              cancelTaskMutation.isPending &&
                              cancelTaskMutation.variables?.handle === row.handleId
                            }
                          />
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                <section aria-label={t`Running now`} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-heading text-h3 font-semibold text-foreground">
                      {t`Running now`}
                    </h2>
                    <Link
                      className="cursor-pointer text-caption text-primary hover:underline"
                      to="/plugins/clio-relay/compute"
                    >
                      {t`Open Compute`}
                    </Link>
                  </div>

                  {runningCount === 0 ? (
                    <div className="rounded-md border border-dashed px-4 py-6 text-center text-ui text-muted-foreground">
                      {t`Nothing is running right now across your conversations.`}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {activeSessions.map((session) => (
                        <ActiveSessionRow
                          key={`session:${session.session_id}`}
                          now={now}
                          onOpen={() => {
                            const href = conversationRoute(session.workspace_id, session.session_id);
                            if (href) void navigate(href);
                          }}
                          onRequestStop={() => handleStopSessionClick(session)}
                          session={session}
                          stopping={
                            cancelSessionMutation.isPending &&
                            cancelSessionMutation.variables?.sessionId === session.session_id
                          }
                        />
                      ))}

                      {activeRuns.map((row) => {
                        const sid = row.targetSessionId ?? row.ownerSessionId;
                        return (
                          <ActivityRunRow
                            key={`run:${row.handleId}`}
                            now={now}
                            onRequestStop={() => handleStopRunClick(row)}
                            onSelect={() => {
                              if (row.handleId) {
                                setSelected({ kind: 'run', handle: row.handleId });
                              } else {
                                const href = runConversationHref(row);
                                if (href) void navigate(href);
                              }
                            }}
                            row={row}
                            selected={selected?.kind === 'run' && selected.handle === row.handleId}
                            sessionTitle={sid ? sessionTitlesById.get(sid) : undefined}
                            stopping={
                              cancelTaskMutation.isPending &&
                              cancelTaskMutation.variables?.handle === row.handleId
                            }
                          />
                        );
                      })}

                      {activeJobs.map((job) => (
                        <ComputeJobRow
                          job={job}
                          key={`job:${job.operation_id}`}
                          onSelect={(chosen) =>
                            setSelected({ kind: 'job', operationId: chosen.operation_id })
                          }
                          selected={
                            selected?.kind === 'job' && selected.operationId === job.operation_id
                          }
                          showConversation
                          showSite
                        />
                      ))}

                      {liveViews.map((view) => (
                        <LiveViewRow
                          key={`view:${view.app_instance_id}`}
                          now={now}
                          onOpen={() => {
                            const href = conversationRoute(view.workspace_id, view.session_id);
                            if (href) void navigate(href);
                          }}
                          onRequestStop={() => handleStopViewClick(view)}
                          stopping={
                            closeViewMutation.isPending &&
                            closeViewMutation.variables?.app_instance_id === view.app_instance_id
                          }
                          view={view}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {upcomingSchedules.length > 0 ? (
                  <section aria-label={t`Upcoming scheduled work`} className="flex flex-col gap-2">
                    <h2 className="font-heading text-h3 font-semibold text-foreground">
                      {t`Upcoming scheduled work`}
                    </h2>
                    <div className="flex flex-col gap-1">
                      {upcomingSchedules.map((schedule) => (
                        <UpcomingScheduleRow
                          key={schedule.id}
                          onOpenAutomations={() => openScheduleAutomations(schedule)}
                          schedule={schedule}
                        />
                      ))}
                    </div>
                  </section>
                ) : null}

                {recentCount > 0 ? (
                  <section aria-label={t`Recent finished and failed`} className="flex flex-col gap-2">
                    <button
                      aria-expanded={recentExpanded}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-left transition-colors hover:bg-hover"
                      onClick={() => setRecentExpanded((open) => !open)}
                      type="button"
                    >
                      {recentExpanded ? (
                        <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                      ) : (
                        <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                      )}
                      <span className="font-heading text-h3 font-semibold text-foreground">
                        {t`Recent finished and failed`}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                        {recentCount}
                      </span>
                    </button>

                    {recentExpanded ? (
                      <div className="flex flex-col gap-1">
                        {recentJobs.map((job) => (
                          <ComputeJobRow
                            job={job}
                            key={`recent-job:${job.operation_id}`}
                            onSelect={(chosen) =>
                              setSelected({ kind: 'job', operationId: chosen.operation_id })
                            }
                            selected={
                              selected?.kind === 'job' && selected.operationId === job.operation_id
                            }
                            showConversation
                            showSite
                          />
                        ))}
                        {recentRuns.map((row) => {
                          const sid = row.targetSessionId ?? row.ownerSessionId;
                          return (
                            <ActivityRunRow
                              key={`recent-run:${row.handleId}`}
                              now={now}
                              onRequestStop={() => undefined}
                              onSelect={() => {
                                if (row.handleId) {
                                  setSelected({ kind: 'run', handle: row.handleId });
                                } else {
                                  const href = runConversationHref(row);
                                  if (href) void navigate(href);
                                }
                              }}
                              row={row}
                              selected={selected?.kind === 'run' && selected.handle === row.handleId}
                              sessionTitle={sid ? sessionTitlesById.get(sid) : undefined}
                              stopping={false}
                            />
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                ) : null}
              </>
            )}
          </div>
        </div>

        {hasDetail ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
            {selectedRun ? (
              <RunTab
                embedded
                onClose={() => setSelected(null)}
                onStop={
                  (isRunActive(selectedRun) ||
                    (isRunWaiting(selectedRun) && selectedRun.cancellable)) &&
                  selectedRun.handleId &&
                  (selectedRun.ownerSessionId ?? selectedRun.targetSessionId)
                    ? () => handleStopRunClick(selectedRun)
                    : undefined
                }
                row={selectedRun}
                stateLabel={runStateLabel(selectedRun, Boolean(selectedRun.cancelRequested))}
                stopping={
                  cancelTaskMutation.isPending &&
                  cancelTaskMutation.variables?.handle === selectedRun.handleId
                }
              />
            ) : selectedJob ? (
              <ComputeJobDetail job={selectedJob} onClose={() => setSelected(null)} />
            ) : null}
          </div>
        ) : null}
      </div>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setConfirmStop(null);
        }}
        open={confirmStop !== null}
      >
        <AlertDialogContent>
          {confirmStop?.kind === 'run' ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t`Stop running work?`}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t`This stops "${confirmStop.row.label}". Unsaved progress in this task may be lost.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="cursor-pointer">{t`Keep running`}</AlertDialogCancel>
                <AlertDialogAction
                  className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={cancelTaskMutation.isPending || cancelSessionMutation.isPending}
                  onClick={() => {
                    const ownerSession =
                      confirmStop.row.ownerSessionId ?? confirmStop.row.targetSessionId;
                    if (confirmStop.row.taskKind === 'Session' && ownerSession) {
                      cancelSessionMutation.mutate({
                        sessionId: ownerSession,
                        children: 'keep',
                      });
                    } else if (ownerSession && confirmStop.row.handleId) {
                      cancelTaskMutation.mutate({
                        sessionId: ownerSession,
                        handle: confirmStop.row.handleId,
                      });
                    }
                  }}
                >
                  {cancelTaskMutation.isPending || cancelSessionMutation.isPending
                    ? t`Stopping…`
                    : t`Stop`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirmStop?.kind === 'session' ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t`Stop conversation reply?`}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t`This conversation has running background work. Choose whether to stop only the reply or stop everything it started.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="flex-wrap gap-2">
                <AlertDialogCancel className="cursor-pointer">{t`Keep running`}</AlertDialogCancel>
                <Button
                  className="cursor-pointer"
                  disabled={cancelSessionMutation.isPending}
                  onClick={() =>
                    cancelSessionMutation.mutate({
                      sessionId: confirmStop.session.session_id,
                      children: 'keep',
                    })
                  }
                  type="button"
                  variant="outline"
                >
                  {t`Stop reply only`}
                </Button>
                <AlertDialogAction
                  className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={cancelSessionMutation.isPending}
                  onClick={() =>
                    cancelSessionMutation.mutate({
                      sessionId: confirmStop.session.session_id,
                      children: 'stop',
                    })
                  }
                >
                  {t`Stop reply and running work`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirmStop?.kind === 'view' ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t`Close live view?`}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t`This closes "${confirmStop.view.label}" and stops its backing service.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="cursor-pointer">{t`Keep open`}</AlertDialogCancel>
                <AlertDialogAction
                  className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={closeViewMutation.isPending}
                  onClick={() => closeViewMutation.mutate(confirmStop.view)}
                >
                  {closeViewMutation.isPending ? t`Closing…` : t`Close view`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </ClioAppShell>
  );
}
