import type {
  ActiveSessionActivity,
  ComputeJob,
  LiveViewActivity,
  ScheduledTurn,
  TaskSnapshot,
} from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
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
import { toast } from 'sonner';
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
import { Button } from '@clio/view-kit/react/button';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ComputeJobDetail, ComputeJobRow } from '@/components/clio/compute-job-components';
import { isComputeJobActive } from '@/lib/compute-job-helpers';
import { HeaderIconButton } from '@clio/view-kit/react/icon-button';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { StateView } from '@clio/view-kit/react/state-view';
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
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import { useNow } from '@/hooks/use-now';
import { useRepository } from '@/hooks/use-repository';
import { formatDuration } from '@clio/view-kit/react/format';
import { friendlyErrorMessage } from '@/lib/friendly-error';
import { jobFromTask } from '@/lib/job-snapshot';
import { formatDateTime } from '@clio/view-kit/react/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@clio/view-kit/react/cn';
import { returnRouteFromState, workspaceIdFromRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  MAX_ACTIVE_TASK_PAGES,
  buildRows,
  expectedTurnsForHandle,
  fetchAllActiveTasks,
  fetchRecentActivityTasksPage,
  isRunTurnActiveForCancel,
  positiveTaskTurn,
  runFailureReason,
  runTurnIdentity,
  runTurnKey,
  scopedRunTurnKey,
  type RunRow,
} from '@/routes/runs-rows';

const ACTIVITY_POLL_MS = 3_000;
const ACTIVITY_LARGE_ACTIVE_POLL_MS = 5_000;
const ACTIVITY_SINGLE_PAGE_LIMIT = 200;
const ACTIVITY_RECENT_PAGE_TARGET = 30;
const RUNNING_SET = new Set<string>(RUNNING_STATES);
const WAITING_SET = new Set<string>(WAITING_USER_STATES);

type SelectedDetail =
  | { kind: 'run'; handle: string }
  | { kind: 'job'; operationId: string }
  | null;

type ConfirmStop =
  | { kind: 'run'; row: RunRow; turnKey: string; expectedTurn?: number }
  | { kind: 'session'; session: ActiveSessionActivity }
  | { kind: 'view'; view: LiveViewActivity }
  | null;

type ActivityRepository = ReturnType<typeof useRepository>;

interface ScopedConfirmStop {
  origin: ConnectionActionOrigin;
  repository: ActivityRepository;
  target: NonNullable<ConfirmStop>;
}

function pendingStopKey(scope: string, kind: 'run' | 'session' | 'view', id: string): string {
  return `${scope}:${kind}:${id}`;
}

function pendingRunStopKey(scope: string, handle: string, turnKey: string): string {
  return `run:${scopedRunTurnKey(scope, handle, turnKey)}`;
}

function isRunActive(row: RunRow): boolean {
  return RUNNING_SET.has(row.state);
}

function isActivityRunStoppable(row: RunRow): boolean {
  const ownerSession = row.ownerSessionId ?? row.targetSessionId;
  return isRunActive(row) && isRunTurnActiveForCancel(row) && Boolean(row.handleId && ownerSession);
}

function isRunWaiting(row: RunRow): boolean {
  return WAITING_SET.has(row.state);
}

function pickFresherTask(a: TaskSnapshot, b: TaskSnapshot): TaskSnapshot {
  const turnA = positiveTaskTurn(a.turn);
  const turnB = positiveTaskTurn(b.turn);
  if (turnA !== undefined && turnB !== undefined && turnA !== turnB) {
    return turnB > turnA ? b : a;
  }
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
  const failureReason =
    row.state === 'failed' || row.state === 'task_state_uncertain'
      ? (row.statusReason ?? runFailureReason(row))
      : undefined;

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
        {failureReason ? <span className="truncate">{failureReason}</span> : null}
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
  const {
    scope,
    captureOrigin,
    isMounted,
    isOriginConnection,
    canApplyLiveUi,
  } = useConnectionActionOrigin();
  const now = useNow(true);
  const workspaceId =
    workspaceIdFromRoute(returnRouteFromState(location.state, settings.endpoint, scope)) ?? '';

  const [activeScope, setActiveScope] = useState(scope);
  const [selectedState, setSelectedState] = useState<{
    scope: string;
    value: SelectedDetail;
  } | null>(null);
  const [recentExpanded, setRecentExpanded] = useState(false);
  const [confirmStopState, setConfirmStopState] = useState<ScopedConfirmStop | null>(null);
  const [pendingStops, setPendingStops] = useState<Record<string, number>>({});
  const continuationScopeKey = `${settings.endpoint}:${scope}`;
  const [continuationBatches, setContinuationBatches] = useState<{
    scopeKey: string;
    batches: number;
  }>({
    scopeKey: continuationScopeKey,
    batches: 0,
  });

  if (activeScope !== scope) {
    setActiveScope(scope);
    if (selectedState !== null) setSelectedState(null);
    if (confirmStopState !== null) setConfirmStopState(null);
  }

  const selected = selectedState?.scope === scope ? selectedState.value : null;
  const confirmStopEntry = confirmStopState?.origin.scope === scope ? confirmStopState : null;

  const setSelected = (value: SelectedDetail) => {
    setSelectedState(value ? { scope, value } : null);
  };

  const trackPendingStop = async <T,>(key: string, work: () => Promise<T>): Promise<T> => {
    setPendingStops((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
    try {
      return await work();
    } finally {
      if (isMounted()) {
        setPendingStops((current) => {
          const nextCount = (current[key] ?? 0) - 1;
          if (nextCount > 0) return { ...current, [key]: nextCount };
          const { [key]: _removed, ...rest } = current;
          return rest;
        });
      }
    }
  };

  const isStopPending = (kind: 'run' | 'session' | 'view', id: string): boolean =>
    id.length > 0 && (pendingStops[pendingStopKey(scope, kind, id)] ?? 0) > 0;

  const isRunTurnStopping = (row: RunRow, turnKey: string): boolean => {
    if (row.taskKind === 'Session') {
      const ownerSession = row.ownerSessionId ?? row.targetSessionId ?? '';
      return isStopPending('session', ownerSession);
    }
    return (
      row.handleId.length > 0 &&
      (pendingStops[pendingRunStopKey(scope, row.handleId, turnKey)] ?? 0) > 0
    );
  };

  const isRunStopping = (row: RunRow): boolean => isRunTurnStopping(row, runTurnKey(row));

  const fallbackNewestScopeRef = useRef<string | null>(null);

  const activityQuery = useQuery({
    queryKey: queryKeys.key('activity-snapshot', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.activitySnapshot(signal),
    refetchInterval: ACTIVITY_POLL_MS,
  });

  const tasksQuery = useInfiniteQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'activity-all'),
    initialPageParam: undefined as { cursor?: string; order?: 'finished' | 'newest' } | undefined,
    queryFn: ({ signal, pageParam }) => {
      const queryScope = scope;
      const preferredOrder =
        pageParam?.order ??
        (fallbackNewestScopeRef.current === queryScope ? 'newest' : 'finished');
      return fetchRecentActivityTasksPage(
        repository,
        {
          cursor: pageParam?.cursor,
          order: preferredOrder,
          targetCount: ACTIVITY_RECENT_PAGE_TARGET,
          onFallbackToNewest: () => {
            fallbackNewestScopeRef.current = queryScope;
          },
        },
        signal,
      );
    },
    getNextPageParam: (page) =>
      page.cursor ? { cursor: page.cursor, order: page.order } : undefined,
    // Space background polls by loaded page count (and slower when a large
    // active backlog already requires multi-page walks) so pagination never
    // causes a poll storm.
    refetchInterval: (query) => {
      const pages = query.state.data?.pages ?? [];
      const loadedCount = pages.reduce((sum, page) => sum + page.tasks.length, 0);
      const baseInterval =
        loadedCount > ACTIVITY_SINGLE_PAGE_LIMIT
          ? ACTIVITY_LARGE_ACTIVE_POLL_MS
          : ACTIVITY_POLL_MS;
      return baseInterval * Math.max(1, pages.length);
    },
  });

  const historyTasks = useMemo(
    () => tasksQuery.data?.pages.flatMap((page) => page.tasks) ?? EMPTY_TASKS,
    [tasksQuery.data],
  );
  const hasMoreRecentTasks = Boolean(tasksQuery.hasNextPage);
  const loadingMoreRecentTasks = tasksQuery.isFetchingNextPage;
  const recentNextPageError = Boolean(tasksQuery.isFetchNextPageError);
  const recentInitialError = Boolean(tasksQuery.isError && historyTasks.length === 0);

  const activeTasksQuery = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'activity-active'),
    queryFn: ({ signal }) => fetchAllActiveTasks(repository, signal),
    refetchInterval: (query) =>
      (query.state.data?.tasks.length ?? 0) > ACTIVITY_SINGLE_PAGE_LIMIT
        ? ACTIVITY_LARGE_ACTIVE_POLL_MS
        : ACTIVITY_POLL_MS,
  });

  const baseActiveCursor = activeTasksQuery.data?.cursor ?? null;
  const activeBatches =
    continuationBatches.scopeKey === continuationScopeKey ? continuationBatches.batches : 0;

  // Key continuation by `activeTasksQuery.dataUpdatedAt` in addition to `baseActiveCursor`
  // so every subsequent active-task poll re-validates continued pages even when pages 1-25
  // still end at the same cursor (preventing resolved waiting tasks from sticking).
  const activeTasksContinuationQuery = useQuery({
    queryKey: queryKeys.key(
      'tasks',
      settings.endpoint,
      scope,
      'activity-active-continuation',
      baseActiveCursor ?? '',
      String(activeTasksQuery.dataUpdatedAt),
      String(activeBatches),
    ),
    queryFn: ({ signal }) =>
      fetchAllActiveTasks(repository, signal, {
        cursor: baseActiveCursor ?? undefined,
        maxPages: activeBatches * MAX_ACTIVE_TASK_PAGES,
      }),
    enabled: Boolean(baseActiveCursor) && activeBatches > 0,
    retry: false,
    staleTime: Infinity,
    gcTime: ACTIVITY_LARGE_ACTIVE_POLL_MS,
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey;
      if (
        Array.isArray(prevKey) &&
        prevKey[0] === 'tasks' &&
        prevKey[1] === settings.endpoint &&
        prevKey[2] === scope &&
        prevKey[3] === 'activity-active-continuation'
      ) {
        return previousData;
      }
      return undefined;
    },
  });

  const continuationData =
    activeBatches > 0 && baseActiveCursor && !activeTasksContinuationQuery.isError
      ? activeTasksContinuationQuery.data
      : undefined;
  const extraActiveTasks = continuationData?.tasks ?? EMPTY_TASKS;
  const continuationLoading =
    activeBatches > 0 && Boolean(baseActiveCursor) && activeTasksContinuationQuery.isFetching;
  const continuationError =
    activeBatches > 0 && Boolean(baseActiveCursor) && activeTasksContinuationQuery.isError;
  const remainingActiveCursor =
    baseActiveCursor === null
      ? null
      : activeBatches === 0 || continuationError || !continuationData
        ? baseActiveCursor
        : continuationData.cursor;
  const hasMoreActiveTasks = Boolean(remainingActiveCursor);
  const activeTasksTotal = activeTasksQuery.data?.total ?? null;
  const loadedActiveTaskCount = useMemo(() => {
    const handles = new Set<string>();
    for (const task of activeTasksQuery.data?.tasks ?? []) handles.add(task.handle);
    for (const task of extraActiveTasks) handles.add(task.handle);
    return handles.size;
  }, [activeTasksQuery.data?.tasks, extraActiveTasks]);

  const handleLoadMoreActiveTasks = () => {
    if (!remainingActiveCursor || !baseActiveCursor || continuationLoading) return;
    if (continuationError) {
      void activeTasksContinuationQuery.refetch();
      return;
    }
    setContinuationBatches({
      scopeKey: continuationScopeKey,
      batches: activeBatches + 1,
    });
  };

  const sessionsQuery = useQuery({
    queryKey: queryKeys.key('session-pages', settings.endpoint, scope, 'activity-sessions'),
    queryFn: async ({ signal }) => (await repository.sessionPage({ limit: 200 }, signal)).sessions,
    staleTime: 15_000,
  });

  const mergedTasks = useMemo(
    () => mergeActivityTasks(activeTasksQuery.data?.tasks, extraActiveTasks, historyTasks),
    [activeTasksQuery.data?.tasks, extraActiveTasks, historyTasks],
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
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey;
      if (
        Array.isArray(prevKey) &&
        prevKey[0] === 'session-pages' &&
        prevKey[1] === settings.endpoint &&
        prevKey[2] === scope &&
        prevKey[3] === 'activity-missing-sessions'
      ) {
        return previousData;
      }
      return undefined;
    },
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

  const invalidateOriginActivityQueries = (
    origin: ConnectionActionOrigin,
    namespaces: readonly ('tasks' | 'activity-snapshot')[],
  ) => {
    for (const namespace of namespaces) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key(namespace, origin.endpoint, origin.scope),
      });
    }
  };

  const reportStopError = (
    origin: ConnectionActionOrigin,
    label: string,
    error: unknown,
  ) => {
    if (!canApplyLiveUi(origin)) return;
    const message = friendlyErrorMessage(error);
    toast.error(t`Could not stop ${label}: ${message}`);
  };

  const cancelTaskMutation = useMutation({
    mutationFn: ({
      origin,
      repository: originRepository,
      sessionId,
      handle,
      turnKey,
      expectedTurn,
    }: {
      origin: ConnectionActionOrigin;
      repository: ActivityRepository;
      sessionId: string;
      handle: string;
      turnKey: string;
      expectedTurn?: number;
      label: string;
    }) => {
      const expectedTurns = expectedTurnsForHandle(handle, expectedTurn);
      return trackPendingStop(pendingRunStopKey(origin.scope, handle, turnKey), () =>
        expectedTurns
          ? originRepository.cancelTasks(sessionId, [handle], { expectedTurns })
          : originRepository.cancelTasks(sessionId, [handle]),
      );
    },
    onSuccess: (_data, variables) => {
      if (canApplyLiveUi(variables.origin)) {
        setConfirmStopState((current) =>
          current &&
          current.origin.scope === variables.origin.scope &&
          current.target.kind === 'run' &&
          current.target.row.handleId === variables.handle &&
          current.target.turnKey === variables.turnKey
            ? null
            : current,
        );
      }
      invalidateOriginActivityQueries(variables.origin, ['tasks', 'activity-snapshot']);
    },
    onError: (error, variables) => {
      reportStopError(variables.origin, variables.label, error);
      invalidateOriginActivityQueries(variables.origin, ['tasks', 'activity-snapshot']);
    },
  });

  const cancelSessionMutation = useMutation({
    mutationFn: ({
      origin,
      repository: originRepository,
      sessionId,
      children,
    }: {
      origin: ConnectionActionOrigin;
      repository: ActivityRepository;
      sessionId: string;
      label: string;
      children: 'keep' | 'stop';
    }) =>
      trackPendingStop(pendingStopKey(origin.scope, 'session', sessionId), () =>
        originRepository.cancelSession(sessionId, undefined, children),
      ),
    onSuccess: (_data, variables) => {
      if (canApplyLiveUi(variables.origin)) {
        setConfirmStopState((current) => {
          if (!current || current.origin.scope !== variables.origin.scope) return current;
          if (
            current.target.kind === 'session' &&
            current.target.session.session_id === variables.sessionId
          ) {
            return null;
          }
          if (
            current.target.kind === 'run' &&
            current.target.row.taskKind === 'Session' &&
            (current.target.row.ownerSessionId ?? current.target.row.targetSessionId) ===
              variables.sessionId
          ) {
            return null;
          }
          return current;
        });
      }
      invalidateOriginActivityQueries(variables.origin, ['activity-snapshot', 'tasks']);
    },
    onError: (error, variables) => {
      reportStopError(variables.origin, variables.label, error);
    },
  });

  const closeViewMutation = useMutation({
    mutationFn: ({
      origin,
      repository: originRepository,
      view,
    }: {
      origin: ConnectionActionOrigin;
      repository: ActivityRepository;
      view: LiveViewActivity;
    }) =>
      trackPendingStop(pendingStopKey(origin.scope, 'view', view.app_instance_id), () =>
        originRepository.closeMcpApp({
          sessionId: view.session_id,
          appInstanceId: view.app_instance_id,
          dataRef: view.data_ref,
        }),
      ),
    onSuccess: (_data, variables) => {
      if (canApplyLiveUi(variables.origin)) {
        setConfirmStopState((current) =>
          current &&
          current.origin.scope === variables.origin.scope &&
          current.target.kind === 'view' &&
          current.target.view.app_instance_id === variables.view.app_instance_id
            ? null
            : current,
        );
      }
      invalidateOriginActivityQueries(variables.origin, ['activity-snapshot']);
    },
    onError: (error, variables) => {
      reportStopError(
        variables.origin,
        variables.view.label || variables.view.tool_name,
        error,
      );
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

  const allRowsByHandle = useMemo(() => {
    const map = new Map<string, RunRow>();
    for (const row of allRows) {
      if (row.handleId) map.set(row.handleId, row);
    }
    return map;
  }, [allRows]);

  const liveConfirmRun =
    confirmStopEntry?.target.kind === 'run'
      ? allRowsByHandle.get(confirmStopEntry.target.row.handleId)
      : undefined;
  const confirmRunPending =
    confirmStopEntry?.target.kind === 'run' &&
    confirmStopEntry.origin.scope === scope &&
    isRunTurnStopping(confirmStopEntry.target.row, confirmStopEntry.target.turnKey);
  const confirmRunSameTurn =
    confirmStopEntry?.target.kind === 'run' &&
    liveConfirmRun !== undefined &&
    runTurnKey(liveConfirmRun) === confirmStopEntry.target.turnKey;
  const confirmStopValid =
    confirmStopEntry !== null &&
    confirmStopEntry.origin.scope === scope &&
    (confirmStopEntry.target.kind !== 'run' ||
      (confirmRunPending && (liveConfirmRun === undefined || confirmRunSameTurn)) ||
      (confirmRunSameTurn &&
        liveConfirmRun !== undefined &&
        isActivityRunStoppable(liveConfirmRun)));
  const confirmStop = confirmStopValid && confirmStopEntry ? confirmStopEntry.target : null;

  // What was to be stopped settled or changed turn: close the question.
  if (confirmStopState && !confirmStopValid) setConfirmStopState(null);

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
    () =>
      nonJobRows
        .filter((row) => !isRunActive(row) && !isRunWaiting(row))
        .sort((a, b) => {
          const at = Date.parse(a.terminalAt || a.updatedAt || a.createdAt || '') || 0;
          const bt = Date.parse(b.terminalAt || b.updatedAt || b.createdAt || '') || 0;
          if (bt !== at) return bt - at;
          return b.handleId.localeCompare(a.handleId);
        }),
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

  const latestTerminalSessionAtById = useMemo(() => {
    const latest = new Map<string, number>();
    for (const row of recentRuns) {
      if (row.taskKind !== 'Session') continue;
      const sid = row.ownerSessionId ?? row.targetSessionId;
      if (!sid) continue;
      const terminalTs = Date.parse(row.terminalAt || '') || 0;
      if (terminalTs <= 0) continue;
      const existing = latest.get(sid) ?? 0;
      if (terminalTs > existing) latest.set(sid, terminalTs);
    }
    return latest;
  }, [recentRuns]);

  // When tasksQuery has refreshed at or after activityQuery and already reports a
  // terminal Session task for a conversation whose terminal_at is at or after the
  // stale active_sessions snapshot's timestamp, suppress that stale Replying row
  // instead of showing the same turn as both Replying and Completed. Genuine newer
  // turns have a newer session timestamp or a fresher activityQuery snapshot.
  const supersededActiveSessionIds = useMemo(() => {
    const ids = new Set<string>();
    if (
      activityQuery.dataUpdatedAt <= 0 ||
      tasksQuery.dataUpdatedAt < activityQuery.dataUpdatedAt
    ) {
      return ids;
    }
    for (const item of activityQuery.data?.active_sessions ?? []) {
      if (item.state !== 'running') continue;
      if (activeSessionIdsWithTask.has(item.session_id)) continue;
      const terminalTs = latestTerminalSessionAtById.get(item.session_id);
      if (!terminalTs) continue;
      const sessionTs = Date.parse(item.updated_at || item.started_at || '') || 0;
      if (sessionTs > 0 && terminalTs >= sessionTs) {
        ids.add(item.session_id);
      }
    }
    return ids;
  }, [
    activityQuery.data?.active_sessions,
    activityQuery.dataUpdatedAt,
    tasksQuery.dataUpdatedAt,
    activeSessionIdsWithTask,
    latestTerminalSessionAtById,
  ]);

  const prevReconcileScopeRef = useRef<string>(scope);
  const prevActiveSessionIdsRef = useRef<Set<string>>(new Set());
  const lastReconciledActivityAtRef = useRef<number>(0);

  // Immediately reconcile /v1/activity when a Session/Subagent task settles while
  // the cached activity snapshot still reports that session active.
  useEffect(() => {
    if (prevReconcileScopeRef.current !== scope) {
      prevReconcileScopeRef.current = scope;
      prevActiveSessionIdsRef.current = activeSessionIdsWithTask;
      lastReconciledActivityAtRef.current = 0;
      return;
    }
    const prev = prevActiveSessionIdsRef.current;
    prevActiveSessionIdsRef.current = activeSessionIdsWithTask;

    const activeSnapshotAt = activityQuery.dataUpdatedAt;
    if (activeSnapshotAt <= 0 || lastReconciledActivityAtRef.current === activeSnapshotAt) {
      return;
    }
    const reportedActiveIds = new Set(
      (activityQuery.data?.active_sessions ?? []).map((item) => item.session_id),
    );
    let taskJustSettled = supersededActiveSessionIds.size > 0;
    if (!taskJustSettled) {
      for (const sid of prev) {
        if (!activeSessionIdsWithTask.has(sid) && reportedActiveIds.has(sid)) {
          taskJustSettled = true;
          break;
        }
      }
    }
    if (taskJustSettled) {
      lastReconciledActivityAtRef.current = activeSnapshotAt;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('activity-snapshot', settings.endpoint, scope),
      });
    }
  }, [
    activeSessionIdsWithTask,
    supersededActiveSessionIds,
    activityQuery.data?.active_sessions,
    activityQuery.dataUpdatedAt,
    queryClient,
    settings.endpoint,
    scope,
  ]);

  const deduplicatedSessions = useMemo(
    () =>
      (activityQuery.data?.active_sessions ?? []).filter(
        (item) =>
          !activeSessionIdsWithTask.has(item.session_id) &&
          !supersededActiveSessionIds.has(item.session_id),
      ),
    [
      activityQuery.data?.active_sessions,
      activeSessionIdsWithTask,
      supersededActiveSessionIds,
    ],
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
    fallbackNewestScopeRef.current = null;
    setContinuationBatches({
      scopeKey: continuationScopeKey,
      batches: 0,
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('activity-snapshot', settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('tasks', settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('session-pages', settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('scheduled-turns', settings.endpoint, scope),
    });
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
    if (!isActivityRunStoppable(row)) return;
    const identity = runTurnIdentity(row);
    setConfirmStopState({
      origin: captureOrigin(),
      repository,
      target: {
        kind: 'run',
        row,
        turnKey: identity.key,
        expectedTurn: identity.turn,
      },
    });
  };

  const handleStopSessionClick = (session: ActiveSessionActivity) => {
    const origin = captureOrigin();
    if (session.has_children) {
      setConfirmStopState({
        origin,
        repository,
        target: { kind: 'session', session },
      });
    } else {
      cancelSessionMutation.mutate({
        origin,
        repository,
        sessionId: session.session_id,
        label: session.session_title || t`Untitled conversation`,
        children: 'keep',
      });
    }
  };

  const handleStopViewClick = (view: LiveViewActivity) => {
    const origin = captureOrigin();
    if (view.has_service) {
      setConfirmStopState({
        origin,
        repository,
        target: { kind: 'view', view },
      });
    } else {
      closeViewMutation.mutate({ origin, repository, view });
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
                      onClick={handleLoadMoreActiveTasks}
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
                          stopping={isStopPending('session', session.session_id)}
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
                            stopping={isRunStopping(row)}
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
                          stopping={isStopPending('session', session.session_id)}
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
                            stopping={isRunStopping(row)}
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
                          stopping={isStopPending('view', view.app_instance_id)}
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

                {recentCount > 0 || hasMoreRecentTasks || recentInitialError ? (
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
                      {recentCount > 0 ? (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                          {hasMoreRecentTasks ? `${recentCount}+` : recentCount}
                        </span>
                      ) : null}
                    </button>

                    {recentInitialError ? (
                      <div
                        className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-meta sm:flex-row sm:items-center sm:justify-between"
                        role="alert"
                      >
                        <span className="min-w-0 text-caption text-destructive">
                          {t`Could not load finished and failed tasks. Try again.`}
                        </span>
                        <Button
                          className="shrink-0 cursor-pointer self-start sm:self-auto"
                          disabled={tasksQuery.isFetching}
                          onClick={() => void tasksQuery.refetch()}
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          {t`Retry`}
                        </Button>
                      </div>
                    ) : null}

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
                        {hasMoreRecentTasks ? (
                          <div
                            className="mt-1 flex flex-col gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-meta sm:flex-row sm:items-center sm:justify-between"
                            role="status"
                          >
                            <span className="min-w-0 text-caption text-muted-foreground">
                              {recentNextPageError
                                ? t`Could not load older tasks. Try again.`
                                : recentCount === 0
                                  ? t`No finished or failed tasks in the loaded pages yet.`
                                  : t`Older finished and failed tasks are available.`}
                            </span>
                            <Button
                              className="shrink-0 cursor-pointer gap-1.5 self-start sm:self-auto"
                              disabled={loadingMoreRecentTasks}
                              onClick={() => void tasksQuery.fetchNextPage()}
                              size="xs"
                              type="button"
                              variant="outline"
                            >
                              {loadingMoreRecentTasks ? (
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
                stopping={isRunStopping(selectedRun)}
              />
            ) : selectedJob ? (
              <ComputeJobDetail job={selectedJob} onClose={() => setSelected(null)} />
            ) : null}
          </div>
        ) : null}
      </div>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setConfirmStopState(null);
        }}
        open={confirmStop !== null}
      >
        <AlertDialogContent>
          {confirmStopEntry && confirmStop?.kind === 'run' ? (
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
                  disabled={isRunTurnStopping(confirmStop.row, confirmStop.turnKey)}
                  onClick={() => {
                    if (
                      !isOriginConnection(confirmStopEntry.origin) ||
                      !liveConfirmRun ||
                      !isActivityRunStoppable(liveConfirmRun) ||
                      runTurnKey(liveConfirmRun) !== confirmStop.turnKey
                    ) {
                      setConfirmStopState(null);
                      return;
                    }
                    const ownerSession =
                      liveConfirmRun.ownerSessionId ?? liveConfirmRun.targetSessionId;
                    if (liveConfirmRun.taskKind === 'Session' && ownerSession) {
                      cancelSessionMutation.mutate({
                        origin: confirmStopEntry.origin,
                        repository: confirmStopEntry.repository,
                        sessionId: ownerSession,
                        label: liveConfirmRun.label,
                        children: 'keep',
                      });
                    } else if (ownerSession && liveConfirmRun.handleId) {
                      cancelTaskMutation.mutate({
                        origin: confirmStopEntry.origin,
                        repository: confirmStopEntry.repository,
                        sessionId: ownerSession,
                        handle: liveConfirmRun.handleId,
                        turnKey: confirmStop.turnKey,
                        expectedTurn:
                          positiveTaskTurn(liveConfirmRun.turn ?? liveConfirmRun.task?.turn) ??
                          confirmStop.expectedTurn,
                        label: liveConfirmRun.label,
                      });
                    }
                  }}
                >
                  {isRunTurnStopping(confirmStop.row, confirmStop.turnKey) ? t`Stopping…` : t`Stop`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirmStopEntry && confirmStop?.kind === 'session' ? (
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
                  disabled={isStopPending('session', confirmStop.session.session_id)}
                  onClick={() => {
                    if (!isOriginConnection(confirmStopEntry.origin)) return;
                    cancelSessionMutation.mutate({
                      origin: confirmStopEntry.origin,
                      repository: confirmStopEntry.repository,
                      sessionId: confirmStop.session.session_id,
                      label: confirmStop.session.session_title || t`Untitled conversation`,
                      children: 'keep',
                    });
                  }}
                  type="button"
                  variant="outline"
                >
                  {t`Stop reply only`}
                </Button>
                <AlertDialogAction
                  className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={isStopPending('session', confirmStop.session.session_id)}
                  onClick={() => {
                    if (!isOriginConnection(confirmStopEntry.origin)) return;
                    cancelSessionMutation.mutate({
                      origin: confirmStopEntry.origin,
                      repository: confirmStopEntry.repository,
                      sessionId: confirmStop.session.session_id,
                      label: confirmStop.session.session_title || t`Untitled conversation`,
                      children: 'stop',
                    });
                  }}
                >
                  {t`Stop reply and running work`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirmStopEntry && confirmStop?.kind === 'view' ? (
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
                  disabled={isStopPending('view', confirmStop.view.app_instance_id)}
                  onClick={() => {
                    if (!isOriginConnection(confirmStopEntry.origin)) return;
                    closeViewMutation.mutate({
                      origin: confirmStopEntry.origin,
                      repository: confirmStopEntry.repository,
                      view: confirmStop.view,
                    });
                  }}
                >
                  {isStopPending('view', confirmStop.view.app_instance_id)
                    ? t`Closing…`
                    : t`Close view`}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </ClioAppShell>
  );
}
