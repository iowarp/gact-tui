import { formatTaskCancellationError } from '@/lib/friendly-error';
import { queryKeys } from '@/lib/query-keys';
import { RUNS_POLL_MS } from '@/lib/runtime-limits';
import type { Session } from '@clio/core/v3';
import {
  keepPreviousData,
  replaceEqualDeep,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { ActivityIcon, ExternalLinkIcon, SearchIcon, WorkflowIcon } from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FilterChips } from '@/components/clio/primitives/filter-chips';
import { FrameDivider } from '@/components/clio/primitives/frame-bar';
import { IconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { MenuRow } from '@/components/clio/primitives/menu-row';
import { SegmentedControl } from '@/components/clio/primitives/segmented-control';
import { StateView } from '@/components/clio/primitives/state-view';
import { runsLoadState } from '@/components/clio/runs-load-state';
import { RunActions } from '@/components/clio/run-actions';
import { RunListRow } from '@/components/clio/run-list-row';
import { RunTab } from '@/components/clio/run-tab';
import {
  runGroup,
  runGroupLabel,
  runStateLabel,
  type RunGroup,
} from '@/components/clio/run-presentation';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  computeSignInPath,
  useComputeSitesNeedingSignIn,
} from '@/hooks/use-compute-sites-needing-sign-in';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import { useStalled } from '@/hooks/use-stalled';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  buildFlowRows,
  buildRows,
  buildSiteSignInRows,
  expectedTurnsForHandle,
  fetchVisibleTasksPage,
  isActiveCancellableTurn,
  retainFlowTools,
  runTurnIdentity,
  runTurnKey,
  scopedRunTurnKey,
  type RunRow,
} from '@/routes/runs-rows';
import { matchesRunState } from '@/lib/session-agent-tasks';
import { returnRouteFromState } from '@/lib/workspace-route-memory';
import { cn } from '@clio/view-kit/react/cn';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useSharedNow } from '@/lib/shared-clock';
import { ph, plural, t } from '@lingui/core/macro';
import {
  cancelDescription,
  flowFooterNote,
  runSourceChips,
  runStateOptions,
  totalNote,
} from '@/routes/runs-page-copy';

export interface RunsSelection {
  handle: string;
  /** The conversation that owns the run. */
  sessionId?: string;
}

const FLOW_SCAN_BATCH = 4;
/** Conversations read per page for the flow index (a few scan batches). */
const FLOW_SESSION_PAGE = 20;
type RunsRepository = ReturnType<typeof useRepository>;
type ConfirmedRunAction = {
  kind: 'cancel';
  row: RunRow;
  turnKey: string;
  authoritative: boolean;
  expectedTurn?: number;
  origin: ConnectionActionOrigin;
  repository: RunsRepository;
};
interface CancelRunVariables {
  row: RunRow;
  turnKey: string;
  authoritative: boolean;
  expectedTurn?: number;
  origin: ConnectionActionOrigin;
  repository: RunsRepository;
}
interface RequestedCancellationEntry {
  scope: string;
  handleId: string;
  turnKey: string;
  authoritative: boolean;
  updatedAt: string;
  refetched: boolean;
}

function isRequestedCancellationStillActive(
  row: RunRow,
  entry: RequestedCancellationEntry,
  pending: boolean,
): boolean {
  if (runTurnKey(row) !== entry.turnKey) return false;
  if (pending) return true;
  if (!isActiveCancellableTurn(row)) return false;
  return entry.authoritative || !(entry.refetched && row.updatedAt !== entry.updatedAt);
}

/**
 * The requested cancellations the server has not answered yet. Returns the same
 * object when every one still waits, so callers can tell that nothing changed.
 */
function withoutAnsweredCancellations(
  current: Record<string, RequestedCancellationEntry>,
  {
    scope,
    allIdle,
    pendingCancellations,
    liveRowsByHandle,
  }: {
    scope: string;
    allIdle: boolean;
    pendingCancellations: Record<string, number>;
    liveRowsByHandle: ReadonlyMap<string, RunRow>;
  },
): Record<string, RequestedCancellationEntry> {
  const waiting = Object.entries(current).filter(([key, entry]) => {
    if (entry.scope !== scope || (pendingCancellations[key] ?? 0) > 0) return true;
    const liveRow = liveRowsByHandle.get(entry.handleId);
    return liveRow
      ? isRequestedCancellationStillActive(liveRow, entry, false)
      : !(entry.refetched && allIdle);
  });
  return waiting.length === Object.keys(current).length ? current : Object.fromEntries(waiting);
}

/** Rows drawn at once; more appear on request so a long history stays light. */
const RUN_ROW_STEP = 150;
const RUN_GROUP_ORDER: readonly RunGroup[] = [
  'needs-you',
  'running',
  'queued',
  'recent',
  'earlier',
];
/**
 * One list row with its actions built from stable inputs, so a poll that leaves a
 * run unchanged doesn't re-render its row, menu and tooltips.
 */
const RunsPageRow = memo(function RunsPageRow({
  row,
  cancelRequested,
  canStop,
  pending,
  selected,
  nested = false,
  onSelect,
  onCancel,
}: {
  row: RunRow;
  cancelRequested: boolean;
  canStop: boolean;
  pending: boolean;
  selected: boolean;
  nested?: boolean;
  onSelect: (row: RunRow) => void;
  onCancel: (row: RunRow) => void;
}) {
  return (
    <RunListRow
      actions={
        row.computeSignInSiteId ? undefined : (
          <RunActions
            onCancel={() => onCancel(row)}
            pending={pending}
            row={{ ...row, cancelRequested }}
          />
        )
      }
      cancelRequested={cancelRequested}
      nested={nested}
      onSelect={onSelect}
      onTitleKeyDown={(event) => {
        if (event.key !== 'Delete' || !canStop) return;
        event.preventDefault();
        onCancel(row);
      }}
      row={row}
      selected={selected}
    />
  );
}, sameRowProps);
/** Props are equal by identity, except the row: a poll rebuilds it, so compare its data. */
function sameRowProps<P extends { row: RunRow }>(previous: P, next: P): boolean {
  return (Object.keys(next) as (keyof P)[]).every((key) =>
    key === 'row'
      ? replaceEqualDeep(previous.row, next.row) === previous.row
      : Object.is(previous[key], next[key]),
  );
}
/**
 * Runs, the workbench tab: every task the system ran (shell, subagents,
 * questions, relay jobs) with its state and type filters and search. A picked
 * run's record takes the tab, with Stop and the run's menu; Back returns to
 * the list as it was.
 */
export function RunsExplorer({
  selected,
  onSelectedChange,
  sessionId,
}: {
  /** The run whose record is shown in place of the list, with its owner when known. */
  selected?: RunsSelection;
  onSelectedChange: (selected: RunsSelection | undefined) => void;
  /** The open conversation, read first for flows. */
  sessionId?: string;
}) {
  const selectedHandle = selected?.handle;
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
  const [category, setCategory] = useState<'executions' | 'flows'>('executions');
  const [activeScope, setActiveScope] = useState(scope);
  const [requestedCancellation, setRequestedCancellation] = useState<
    Record<string, RequestedCancellationEntry>
  >({});
  const [pendingCancellations, setPendingCancellations] = useState<Record<string, number>>({});
  const [flowScanLimit, setFlowScanLimit] = useState(FLOW_SCAN_BATCH);
  const [search, setSearch] = useState('');
  // Show recent runs across all states (including failed ones) by default so
  // a run that just failed is never hidden when opening Runs.
  const [stateFilter, setStateFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [confirmedActionState, setConfirmedActionState] = useState<ConfirmedRunAction>();
  const [searchOpen, setSearchOpen] = useState(false);

  if (activeScope !== scope) {
    setActiveScope(scope);
    if (confirmedActionState !== undefined) setConfirmedActionState(undefined);
  }

  const isRowTurnPending = (handleId: string, turnKey: string): boolean =>
    (pendingCancellations[scopedRunTurnKey(scope, handleId, turnKey)] ?? 0) > 0;
  const isRowCancelPending = (row: RunRow): boolean =>
    isRowTurnPending(row.handleId, runTurnKey(row));
  const isRowCancelRequested = (row: RunRow): boolean => {
    if (row.cancelRequested) return true;
    const turnKey = runTurnKey(row);
    const entry = requestedCancellation[scopedRunTurnKey(scope, row.handleId, turnKey)];
    if (!entry) return false;
    return isRequestedCancellationStillActive(row, entry, isRowTurnPending(row.handleId, turnKey));
  };
  const pageRef = useRef<HTMLDivElement>(null);
  // `/` searches the list from anywhere on the page, including before anything has focus.
  const searchRegion = useMemo<RefObject<Element | null>>(
    () => ({
      get current() {
        const active = document.activeElement;
        return !active || active === document.body ? document.body : pageRef.current;
      },
    }),
    [],
  );
  useShortcut('list-search', () => setSearchOpen(true), { region: searchRegion });
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
  });
  // Flows are indexed from conversations a page at a time, newest first (never
  // every session); the open conversation, when there is one, is read first.
  const currentFlowSession = sessionId || undefined;
  const flowSessionPages = useInfiniteQuery({
    queryKey: queryKeys.key('session-pages', settings.endpoint, 'runs-flows'),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      repository.sessionPage({ limit: FLOW_SESSION_PAGE, cursor: pageParam }, signal),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: category === 'flows',
  });
  // Keep one filter-invariant task list by merging active tasks with the paged
  // history, so active runs stay visible and every filter chip always reports
  // its own count regardless of which filter is selected.
  const runs = useInfiniteQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, false),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      fetchVisibleTasksPage(repository, { cursor: pageParam, activeOnly: false }, signal),
    getNextPageParam: (page) => page.cursor ?? undefined,
    // A refetch re-reads every loaded page; spacing it by the page count keeps the
    // list's reads per minute the same however far it has been paged.
    refetchInterval: (query) => RUNS_POLL_MS * Math.max(1, query.state.data?.pages.length ?? 1),
  });
  const activeRuns = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, true),
    queryFn: ({ signal }) => fetchVisibleTasksPage(repository, { activeOnly: true }, signal),
    refetchInterval: RUNS_POLL_MS,
  });
  const tasks = useMemo(
    () => [
      ...new Map(
        [
          ...(runs.data?.pages.flatMap((page) => page.tasks) ?? []),
          ...(activeRuns.data?.tasks ?? []),
        ].map((task) => [task.handle, task]),
      ).values(),
    ],
    [activeRuns.data, runs.data],
  );
  // The sessions the shown rows name (task owners, the open conversation), by id.
  const namedSessionIds = useMemo(
    () =>
      [
        ...new Set(
          [
            currentFlowSession,
            selected?.sessionId,
            ...tasks.map((task) => task.owner.session_id),
          ].filter((id): id is string => Boolean(id)),
        ),
      ].toSorted(),
    [currentFlowSession, selected?.sessionId, tasks],
  );
  const namedSessions = useQuery({
    queryKey: queryKeys.key('session-directory', settings.endpoint, ...namedSessionIds),
    queryFn: ({ signal }) => repository.sessionsById(namedSessionIds, signal),
    enabled: namedSessionIds.length > 0,
    placeholderData: keepPreviousData,
  });
  const pagedFlowSessions = useMemo(
    () => flowSessionPages.data?.pages.flatMap((page) => page.sessions) ?? [],
    [flowSessionPages.data],
  );
  const flowSessionTotal = flowSessionPages.data?.pages[0]?.total ?? pagedFlowSessions.length;
  const orderedFlowSessions = useMemo(() => {
    const current = namedSessions.data?.find((session) => session.id === currentFlowSession);
    return current
      ? [current, ...pagedFlowSessions.filter((session) => session.id !== current.id)]
      : pagedFlowSessions;
  }, [currentFlowSession, namedSessions.data, pagedFlowSessions]);
  const sessions = useMemo(() => {
    const byId = new Map<string, Session>();
    for (const session of [...orderedFlowSessions, ...(namedSessions.data ?? [])]) {
      byId.set(session.id, session);
    }
    return {
      data: [...byId.values()],
      error: namedSessions.error ?? flowSessionPages.error,
      isPending:
        (namedSessionIds.length > 0 && namedSessions.isPending) ||
        (category === 'flows' && flowSessionPages.isPending),
    };
  }, [
    category,
    flowSessionPages.error,
    flowSessionPages.isPending,
    namedSessionIds.length,
    namedSessions.data,
    namedSessions.error,
    namedSessions.isPending,
    orderedFlowSessions,
  ]);
  const flowTranscripts = useQueries({
    queries: orderedFlowSessions.map((session, index) => ({
      enabled: category === 'flows' && index < flowScanLimit,
      queryKey: queryKeys.transcript(scope, session.id, 'flow-tools'),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        retainFlowTools(await repository.transcript(session.id, signal)),
      staleTime: RUNS_POLL_MS,
    })),
  });
  const refreshRuns = useCallback(
    () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.key('tasks', settings.endpoint, scope) }),
    [queryClient, scope, settings.endpoint],
  );
  const invalidateOriginRunQueries = (origin: ConnectionActionOrigin) =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('tasks', origin.endpoint, origin.scope),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('run-snapshot', origin.endpoint, origin.scope),
      }),
    ]);
  const cancel = useMutation({
    mutationFn: async ({
      row,
      turnKey,
      authoritative,
      expectedTurn,
      origin,
      repository: originRepository,
    }: CancelRunVariables) => {
      if (!row.ownerSessionId) throw new Error(t`The task owner is unavailable`);
      if (!isOriginConnection(origin)) return { skipped: true as const };
      const turnScopedKey = scopedRunTurnKey(origin.scope, row.handleId, turnKey);
      const expectedTurns = expectedTurnsForHandle(row.handleId, expectedTurn);
      setRequestedCancellation((current) => ({
        ...current,
        [turnScopedKey]: {
          scope: origin.scope,
          handleId: row.handleId,
          turnKey,
          authoritative,
          updatedAt: row.updatedAt,
          refetched: false,
        },
      }));
      setPendingCancellations((current) => ({
        ...current,
        [turnScopedKey]: (current[turnScopedKey] ?? 0) + 1,
      }));
      try {
        if (expectedTurns) {
          await originRepository.cancelTasks(row.ownerSessionId, [row.handleId], { expectedTurns });
        } else {
          await originRepository.cancelTasks(row.ownerSessionId, [row.handleId]);
        }
        return { skipped: false as const };
      } finally {
        if (isMounted()) {
          setPendingCancellations((current) => {
            const nextCount = (current[turnScopedKey] ?? 0) - 1;
            if (nextCount > 0) return { ...current, [turnScopedKey]: nextCount };
            const { [turnScopedKey]: _removed, ...rest } = current;
            return rest;
          });
        }
      }
    },
    onSuccess: async (result, variables) => {
      if (result?.skipped) return;
      const turnScopedKey = scopedRunTurnKey(
        variables.origin.scope,
        variables.row.handleId,
        variables.turnKey,
      );
      if (canApplyLiveUi(variables.origin)) {
        setConfirmedActionState((current) =>
          current &&
          current.origin.scope === variables.origin.scope &&
          current.row.handleId === variables.row.handleId &&
          current.turnKey === variables.turnKey
            ? undefined
            : current,
        );
      }
      await invalidateOriginRunQueries(variables.origin);
      if (isMounted()) {
        setRequestedCancellation((current) => {
          const entry = current[turnScopedKey];
          if (!entry) return current;
          return {
            ...current,
            [turnScopedKey]: { ...entry, refetched: true },
          };
        });
      }
      if (canApplyLiveUi(variables.origin)) {
        toast.success(t`Cancellation requested`);
      }
    },
    onError: (error, variables) => {
      const turnScopedKey = scopedRunTurnKey(
        variables.origin.scope,
        variables.row.handleId,
        variables.turnKey,
      );
      if (isMounted()) {
        setRequestedCancellation((current) => {
          if (!current[turnScopedKey]) return current;
          const { [turnScopedKey]: _removed, ...rest } = current;
          return rest;
        });
      }
      void invalidateOriginRunQueries(variables.origin);
      if (canApplyLiveUi(variables.origin)) {
        toast.error(formatTaskCancellationError(error));
      }
    },
  });
  const location = useLocation();
  const navigate = useNavigate();
  const activityReturnState = {
    endpoint: settings.endpoint,
    scope,
    from: location.pathname.startsWith('/workspaces/')
      ? `${location.pathname}${location.search}`
      : returnRouteFromState(location.state, settings.endpoint, scope),
  };
  const sitesNeedingSignIn = useComputeSitesNeedingSignIn();
  const executionRows = useMemo(
    () => [
      ...buildSiteSignInRows(sitesNeedingSignIn),
      ...buildRows(tasks, sessions.data ?? [], workspaces.data ?? []),
    ],
    [sitesNeedingSignIn, tasks, sessions.data, workspaces.data],
  );
  const flowRows = useMemo(
    () =>
      buildFlowRows(
        flowTranscripts.flatMap((query) => (query.data ? [query.data] : [])),
        sessions.data ?? [],
        workspaces.data ?? [],
        tasks,
      ),
    [sessions.data, flowTranscripts, workspaces.data, tasks],
  );
  const rows = category === 'flows' ? flowRows : executionRows;
  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows.filter((row) => {
      const stateMatches = matchesRunState(row.state, stateFilter);
      const sourceMatches =
        category === 'flows' || sourceFilter === 'all' || row.source === sourceFilter;
      const searchMatches =
        !query ||
        [
          row.label,
          row.workspaceLabel,
          row.state,
          row.reportedStatus,
          row.host,
          row.placement,
          row.taskId,
        ]
          .join(' ')
          .toLowerCase()
          .includes(query);
      return stateMatches && sourceMatches && searchMatches;
    });
  }, [category, rows, search, sourceFilter, stateFilter]);
  const [visibleLimit, setVisibleLimit] = useState(RUN_ROW_STEP);
  const shownRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit],
  );
  const flowError = flowTranscripts.find((query) => query.error)?.error;
  const error =
    category === 'flows'
      ? (sessions.error ?? workspaces.error ?? (flowRows.length === 0 ? flowError : null))
      : (runs.error ?? sessions.error ?? workspaces.error);
  const flowsIndexed = flowTranscripts.filter(
    (query) => query.data !== undefined || query.isError,
  ).length;
  const flowsRemaining = Math.max(0, flowSessionTotal - flowsIndexed);
  const flowsIndexing = flowTranscripts.slice(0, flowScanLimit).some((query) => query.isFetching);
  const flowFailures = flowTranscripts.filter((query) => query.isError).length;
  const loading =
    sessions.isPending ||
    workspaces.isPending ||
    (category === 'executions' ? runs.isPending : flowRows.length === 0 && flowsIndexing);
  // A list that does not arrive says why within the stall limit, with a retry
  // and a way to stop waiting, instead of a spinner that never ends.
  const connection = useConnectionIndicatorState({ poll: false });
  const unreachable = connection === 'offline';
  const stalled = useStalled(loading);
  const [stoppedWaiting, setStoppedWaiting] = useState(false);
  if (stoppedWaiting && !loading) setStoppedWaiting(false);
  const retryLoading = () => {
    setStoppedWaiting(false);
    void refreshRuns();
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('workspaces', settings.endpoint),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('session-directory', settings.endpoint),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('session-pages', settings.endpoint, 'runs-flows'),
    });
  };
  const stopWaiting = () => {
    setStoppedWaiting(true);
    void queryClient.cancelQueries({ queryKey: queryKeys.key('tasks', settings.endpoint, scope) });
  };
  const loadState = runsLoadState({
    error,
    loading,
    stoppedWaiting,
    unreachable,
    stalled,
    flows: category === 'flows',
    onRefresh: () => void refreshRuns(),
    onRetry: retryLoading,
    onStopWaiting: stopWaiting,
  });
  const now = useSharedNow(true, { periodMs: 60_000 });
  const shownHandles = useMemo(() => new Set(shownRows.map((row) => row.handleId)), [shownRows]);
  const groups = useMemo(() => {
    const childrenByParent = new Map<string, RunRow[]>();
    const topRows: RunRow[] = [];
    for (const row of shownRows) {
      if (row.isRelayJobChild && row.parentHandle && shownHandles.has(row.parentHandle)) {
        const list = childrenByParent.get(row.parentHandle);
        if (list) list.push(row);
        else childrenByParent.set(row.parentHandle, [row]);
      } else {
        topRows.push(row);
      }
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => {
        if (a.jobIndex !== undefined && b.jobIndex !== undefined && a.jobIndex !== b.jobIndex) {
          return a.jobIndex - b.jobIndex;
        }
        const at = Date.parse(a.createdAt || a.updatedAt || '') || 0;
        const bt = Date.parse(b.createdAt || b.updatedAt || '') || 0;
        return at - bt;
      });
    }
    const byGroup = new Map<RunGroup, RunRow[]>();
    for (const row of topRows) {
      const group = runGroup(row.state, row.updatedAt || row.terminalAt || row.createdAt, now);
      const list = byGroup.get(group);
      if (list) list.push(row);
      else byGroup.set(group, [row]);
    }
    return RUN_GROUP_ORDER.flatMap((group) => {
      const groupRows = byGroup.get(group);
      if (!groupRows) return [];
      const sorted = [...groupRows].sort((a, b) => {
        const signInOrder =
          Number(Boolean(b.computeSignInSiteId)) - Number(Boolean(a.computeSignInSiteId));
        if (signInOrder !== 0) return signInOrder;
        const at = Date.parse(a.updatedAt || a.terminalAt || a.createdAt || '') || 0;
        const bt = Date.parse(b.updatedAt || b.terminalAt || b.createdAt || '') || 0;
        return bt - at;
      });
      const expanded: RunRow[] = [];
      for (const row of sorted) {
        expanded.push(row);
        const children = childrenByParent.get(row.handleId);
        if (children) expanded.push(...children);
      }
      return [{ group, rows: expanded, count: sorted.length }];
    });
  }, [now, shownHandles, shownRows]);
  const listedRow = selectedHandle
    ? (executionRows.find((row) => row.handleId === selectedHandle) ??
      flowRows.find((row) => row.handleId === selectedHandle))
    : undefined;
  // A run opened from its conversation may be past the loaded pages: read it from its owner.
  const ownRun = useQuery({
    queryKey: queryKeys.key(
      'run-snapshot',
      settings.endpoint,
      scope,
      selected?.sessionId,
      selectedHandle,
    ),
    queryFn: ({ signal }) =>
      repository.sessionTask(selected?.sessionId ?? '', selectedHandle ?? '', signal),
    enabled: Boolean(selectedHandle && selected?.sessionId && !listedRow && !runs.isPending),
    refetchInterval: (query) =>
      query.state.data === null || query.state.data?.terminal_at ? false : RUNS_POLL_MS,
    retry: false,
  });
  const ownRow = useMemo(
    () =>
      ownRun.data
        ? buildRows([ownRun.data], sessions.data ?? [], workspaces.data ?? [], {
            includeChildTasks: true,
          })[0]
        : undefined,
    [ownRun.data, sessions.data, workspaces.data],
  );
  const selectedRow = listedRow ?? (ownRow?.handleId === selectedHandle ? ownRow : undefined);
  const liveRowsByHandle = useMemo(() => {
    const map = new Map<string, RunRow>();
    for (const row of flowRows) map.set(row.handleId, row);
    for (const row of executionRows) map.set(row.handleId, row);
    if (ownRow && !map.has(ownRow.handleId)) map.set(ownRow.handleId, ownRow);
    return map;
  }, [executionRows, flowRows, ownRow]);
  const liveConfirmedRow = confirmedActionState
    ? liveRowsByHandle.get(confirmedActionState.row.handleId)
    : undefined;
  const confirmedRowSameTurn =
    liveConfirmedRow !== undefined &&
    confirmedActionState !== undefined &&
    runTurnKey(liveConfirmedRow) === confirmedActionState.turnKey;
  const confirmedTurnPending = confirmedActionState
    ? confirmedActionState.origin.scope === scope &&
      isRowTurnPending(confirmedActionState.row.handleId, confirmedActionState.turnKey)
    : false;
  const confirmedAction =
    confirmedActionState &&
    confirmedActionState.origin.scope === scope &&
    ((confirmedTurnPending && (liveConfirmedRow === undefined || confirmedRowSameTurn)) ||
      (confirmedRowSameTurn &&
        liveConfirmedRow !== undefined &&
        isActiveCancellableTurn(liveConfirmedRow)))
      ? confirmedActionState
      : undefined;

  // The run under confirmation settled or changed turn: close the question.
  if (confirmedActionState && !confirmedAction) setConfirmedActionState(undefined);

  const allIdle = !runs.isFetching && !activeRuns.isFetching && !ownRun.isFetching;
  const pruneCancellations = (current: Record<string, RequestedCancellationEntry>) =>
    withoutAnsweredCancellations(current, {
      scope,
      allIdle,
      pendingCancellations,
      liveRowsByHandle,
    });
  if (pruneCancellations(requestedCancellation) !== requestedCancellation)
    setRequestedCancellation(pruneCancellations);
  // A run asked for without its owner can only be found in the list, and it may have
  // finished: show all states. One with its owner is read directly.
  const [askedFor, setAskedFor] = useState(selected);
  if (askedFor !== selected) {
    setAskedFor(selected);
    if (selected && !selected.sessionId) setStateFilter('all');
  }
  const selectRun = useCallback(
    (row: RunRow) => {
      if (row.computeSignInSiteId) {
        navigate(computeSignInPath(row.computeSignInSiteId));
        return;
      }
      onSelectedChange({ handle: row.handleId, sessionId: row.ownerSessionId });
    },
    [navigate, onSelectedChange],
  );
  const closeRun = useCallback(() => onSelectedChange(undefined), [onSelectedChange]);
  const canStopRow = (row: RunRow) =>
    isActiveCancellableTurn(row) && !isRowCancelRequested(row) && !isRowCancelPending(row);
  const confirmCancel = useCallback(
    (row: RunRow) => {
      if (!isActiveCancellableTurn(row)) return;
      const identity = runTurnIdentity(row);
      setConfirmedActionState({
        kind: 'cancel',
        row,
        turnKey: identity.key,
        authoritative: identity.authoritative,
        expectedTurn: identity.turn,
        origin: captureOrigin(),
        repository,
      });
    },
    [captureOrigin, repository],
  );
  const runActions = (row: RunRow, part?: 'menu') => {
    const cancelRequested = isRowCancelRequested(row);
    return (
      <RunActions
        onCancel={() => confirmCancel(row)}
        part={part}
        pending={isRowCancelPending(row)}
        row={{ ...row, cancelRequested }}
      />
    );
  };
  // Every chip counts its own filter over the same loaded run list, excluding
  // nested relay job rows whose parent is also in that filter so chips and
  // group headers count the exact same top-level items.
  const stateCount = (value: string) => {
    const matched = rows.filter((row) => matchesRunState(row.state, value));
    const matchedHandles = new Set(matched.map((row) => row.handleId));
    return matched.filter(
      (row) => !(row.isRelayJobChild && row.parentHandle && matchedHandles.has(row.parentHandle)),
    ).length;
  };
  const stateOptions = runStateOptions().map((option) => ({
    ...option,
    count: option.value === 'all' ? undefined : stateCount(option.value),
  }));
  const currentState =
    stateOptions.find((option) => option.value === stateFilter) ?? stateOptions[0];
  const stateLabel = currentState.label;
  const stateCountShown = currentState.count;
  // The chips are the states themselves; no chip chosen shows all of them.
  const stateChips = stateOptions.filter((option) => option.value !== 'all');
  const canIndexMore =
    category === 'flows' &&
    (flowScanLimit < orderedFlowSessions.length || Boolean(flowSessionPages.hasNextPage));
  const indexMore = () => {
    // Read the next page of conversations when the indexed ones run out.
    if (
      flowScanLimit + FLOW_SCAN_BATCH > orderedFlowSessions.length &&
      flowSessionPages.hasNextPage
    ) {
      void flowSessionPages.fetchNextPage();
    }
    setFlowScanLimit((current) => current + FLOW_SCAN_BATCH);
  };
  const footerNote =
    category === 'executions'
      ? runs.hasNextPage
        ? runs.data?.pages[0]?.total == null ||
          tasks.length > executionRows.length
          ? t`More available; search covers loaded runs.`
          : totalNote(runs.data.pages[0].total ?? 0)
        : undefined
      : flowFooterNote(flowsRemaining > 0, flowsIndexed, flowSessionTotal, flowFailures);
  const showFooter =
    Boolean(footerNote) ||
    filteredRows.length > visibleLimit ||
    Boolean(runs.hasNextPage && category === 'executions') ||
    (canIndexMore && filteredRows.length > 0);

  const bar = (
    <div
      className="@container/runbar flex min-h-10 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border py-1.5 pr-2.5 pl-3.5"
      data-slot="runs-list-bar"
    >
      <SegmentedControl
        className="mr-1"
        iconOnly
        label={t`Run categories`}
        onValueChange={setCategory}
        options={[
          { value: 'executions', label: t`Executions`, icon: <ActivityIcon aria-hidden="true" /> },
          { value: 'flows', label: t`Flows`, icon: <WorkflowIcon aria-hidden="true" /> },
        ]}
        value={category}
      />
      <Button
        asChild
        className="h-6 shrink-0 cursor-pointer gap-1 px-1.5 text-caption text-muted-foreground hover:text-foreground"
        size="xs"
        variant="ghost"
      >
        <Link state={activityReturnState} to="/activity">
          <span>{t`All activity`}</span>
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </Link>
      </Button>
      <FilterChips
        className="hidden @[440px]/runbar:flex"
        label={t`Filter by state`}
        none="all"
        onValueChange={setStateFilter}
        options={stateChips}
        showLabels
        value={stateFilter}
      />
      <DropdownMenu modal={false}>
        <NamedTooltip label={t`Filter by state: ${stateLabel}`}>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={
                stateCountShown === undefined
                  ? t`Filter by state: ${stateLabel}`
                  : t`Filter by state: ${stateLabel}, ${stateCountShown}`
              }
              className={cn(
                'h-6 w-auto shrink-0 gap-1 rounded-[12px] border border-border px-2 text-label font-medium text-muted-foreground @[440px]/runbar:hidden [&_svg:not([class*=size-])]:size-[13px]',
                stateFilter !== 'all' && 'border-accent-border bg-accent text-accent-foreground',
              )}
              size="sm"
              variant="ghost"
            >
              {currentState.icon}
              <span>{currentState.label}</span>
              {currentState.count === undefined ? null : (
                <span className="tabular-nums">{currentState.count}</span>
              )}
            </Button>
          </DropdownMenuTrigger>
        </NamedTooltip>
        <DropdownMenuContent align="start" className="w-56">
          {stateOptions.map((option) => (
            <DropdownMenuItem key={option.value} onSelect={() => setStateFilter(option.value)}>
              <MenuRow
                checked={option.value === stateFilter}
                icon={option.icon}
                label={option.label}
                value={option.count === undefined ? undefined : String(option.count)}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {category === 'executions' ? (
        <>
          <FrameDivider className="mx-1 hidden @[480px]/runbar:block" />
          <FilterChips
            className="hidden @[480px]/runbar:flex"
            label={t`Filter by execution type`}
            none="all"
            onValueChange={setSourceFilter}
            options={runSourceChips()}
            showLabels
            value={sourceFilter}
          />
        </>
      ) : null}
      <span aria-hidden="true" className="flex-1" />
      <span className="hidden shrink-0 text-label text-faint tabular-nums @[520px]/runbar:inline">
        {category === 'flows'
          ? plural(filteredRows.length, { one: '# flow', other: '# flows' })
          : plural(filteredRows.length, { one: '# run', other: '# runs' })}
      </span>
      {searchOpen || search ? (
        <div className="relative w-44 min-w-24 shrink">
          <SearchIcon
            aria-hidden="true"
            className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label={t`Search runs`}
            autoFocus
            className="h-7 pl-7 text-meta"
            onBlur={() => {
              if (!search) setSearchOpen(false);
            }}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              setSearch('');
              setSearchOpen(false);
            }}
            placeholder={category === 'flows' ? t`Search flows` : t`Search runs`}
            data-hint={
              category === 'flows'
                ? t`Search flow, workspace, or state`
                : t`Search run, workspace, state, host, or task`
            }
            value={search}
          />
        </div>
      ) : (
        <IconButton
          icon={<SearchIcon aria-hidden="true" />}
          label={t`Search runs`}
          onClick={() => setSearchOpen(true)}
          shortcut="list-search"
          size="sm"
        />
      )}
    </div>
  );

  const list = (
    <div
      className="@container/runs clio-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 pt-1 pb-2"
      data-run-list=""
    >
      {loadState ??
        (filteredRows.length === 0 ? (
          category === 'flows' && !search ? (
            <StateView
              action={
                canIndexMore
                  ? {
                      label: flowsIndexing ? t`Indexing…` : t`Index more sessions`,
                      onClick: indexMore,
                    }
                  : undefined
              }
              detail={footerNote}
              kind="empty"
              title={t`No flows started in the indexed conversations.`}
            />
          ) : (
            <StateView kind="empty" title={t`No runs match the current search and filters.`} />
          )
        ) : (
          groups.map(({ group, rows: groupRows, count }, groupIndex) => (
            <section
              // i18n-ignore: element id
              aria-labelledby={`runs-group-${group}`}
              className="mb-1 max-w-[840px]"
              key={group}
            >
              <h2
                className="flex h-6 items-center gap-2 px-2 text-caption font-semibold text-muted-foreground"
                id={`runs-group-${group}`}
              >
                <span>{runGroupLabel(group)}</span>
                <span className="font-normal tabular-nums">{count}</span>
                {groupIndex === 0 ? (
                  <span className="ml-auto font-normal text-faint">{t`Updated`}</span>
                ) : null}
              </h2>
              {groupRows.map((row) => (
                <RunsPageRow
                  canStop={Boolean(canStopRow(row))}
                  cancelRequested={isRowCancelRequested(row)}
                  key={row.handleId}
                  nested={Boolean(
                    row.isRelayJobChild && row.parentHandle && shownHandles.has(row.parentHandle),
                  )}
                  onCancel={confirmCancel}
                  onSelect={selectRun}
                  pending={isRowCancelPending(row)}
                  row={row}
                  selected={row.handleId === selectedHandle}
                />
              ))}
            </section>
          ))
        ))}
      {showFooter && !(filteredRows.length === 0 && category === 'flows' && !search) ? (
        <div className="mt-1 flex h-8 max-w-[840px] min-w-0 items-center gap-3 px-2 text-label whitespace-nowrap text-muted-foreground">
          {footerNote ? <span className="min-w-0 truncate">{footerNote}</span> : null}
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {filteredRows.length > visibleLimit ? (
              <Button
                onClick={() => setVisibleLimit((current) => current + RUN_ROW_STEP)}
                size="xs"
                variant="ghost"
              >
                {t`Show ${ph({ count: Math.min(RUN_ROW_STEP, filteredRows.length - visibleLimit) })} more`}
              </Button>
            ) : null}
            {category === 'executions' && runs.hasNextPage ? (
              <Button
                disabled={runs.isFetchingNextPage}
                onClick={() => void runs.fetchNextPage()}
                size="xs"
                variant="ghost"
              >
                {runs.isFetchingNextPage ? t`Loading…` : t`Load more tasks`}
              </Button>
            ) : null}
            {canIndexMore ? (
              <Button
                disabled={flowsIndexing || flowSessionPages.isFetchingNextPage}
                onClick={indexMore}
                size="xs"
                variant="ghost"
              >
                {flowsIndexing ? t`Indexing…` : t`Index more sessions`}
              </Button>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );

  const confirmPending = confirmedAction
    ? isRowTurnPending(confirmedAction.row.handleId, confirmedAction.turnKey)
    : false;

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background"
      data-slot="runs-explorer"
      ref={pageRef}
    >
      {selectedRow ? (
        <RunTab
          actions={runActions(selectedRow, 'menu')}
          embedded
          onClose={closeRun}
          onStop={selectedRow.cancellable ? () => confirmCancel(selectedRow) : undefined}
          row={selectedRow}
          stopping={isRowCancelRequested(selectedRow) || isRowCancelPending(selectedRow)}
          stateLabel={runStateLabel(selectedRow, isRowCancelRequested(selectedRow))}
        />
      ) : (
        <>
          {bar}
          {list}
        </>
      )}
      <AlertDialog
        onOpenChange={(open) => !open && setConfirmedActionState(undefined)}
        open={Boolean(confirmedAction)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Cancel this task?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmedAction ? cancelDescription(confirmedAction.row) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t`Keep run`}</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmPending}
              onClick={(event) => {
                event.preventDefault();
                if (
                  !confirmedAction ||
                  !isOriginConnection(confirmedAction.origin) ||
                  !liveConfirmedRow ||
                  !isActiveCancellableTurn(liveConfirmedRow) ||
                  runTurnKey(liveConfirmedRow) !== confirmedAction.turnKey
                ) {
                  setConfirmedActionState(undefined);
                  return;
                }
                const liveIdentity = runTurnIdentity(liveConfirmedRow);
                cancel.mutate({
                  row: liveConfirmedRow,
                  turnKey: confirmedAction.turnKey,
                  authoritative: liveIdentity.authoritative,
                  expectedTurn: liveIdentity.turn ?? confirmedAction.expectedTurn,
                  origin: confirmedAction.origin,
                  repository: confirmedAction.repository,
                });
              }}
              variant="destructive"
            >
              {confirmPending ? t`Requesting cancellation…` : t`Cancel task`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
