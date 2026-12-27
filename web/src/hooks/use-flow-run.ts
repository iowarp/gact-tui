import { flowRunActive, type FlowRun, type SubagentRun } from '@clio/core/v3';
import {
  type InvalidateQueryFilters,
  isCancelledError,
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { agentTaskToSubagent } from '@/lib/session-agent-tasks';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import type { SubagentOpenTarget } from '@/components/clio/subagent-card';
import {
  runAsksQuestions,
  runQuestions,
  type FlowQuestion,
} from '@/components/clio/flow-run-edits';
import { settledTaskStatus } from '@/components/clio/flow-run-presentation';

/** Cadence for re-reading a running flow. Unit: milliseconds. */
export const FLOW_RUN_POLL_MS = 2_000;

function handleResolvesToChild(
  queryClient: QueryClient,
  scope: string,
  handle: string | null | undefined,
  childSessionId: string,
): boolean {
  if (!handle) return false;
  return (
    queryClient.getQueryData<string>(queryKeys.key('task-child-session', scope, handle)) ===
      childSessionId ||
    queryClient.getQueryData<string>(queryKeys.key('run-child-session', scope, handle)) ===
      childSessionId
  );
}

function flowRunReferencesChild(
  queryClient: QueryClient,
  scope: string,
  run: FlowRun,
  childSessionId: string,
): boolean {
  const matchesEntry = (entry: {
    child_session_id?: string | null;
    handle?: string | null;
    turns?: readonly { handle: string }[];
  }) =>
    entry.child_session_id === childSessionId ||
    handleResolvesToChild(queryClient, scope, entry.handle, childSessionId) ||
    Boolean(entry.turns?.some((turn) => handleResolvesToChild(queryClient, scope, turn.handle, childSessionId)));
  return (
    run.calls.some(matchesEntry) ||
    (run.view?.steps.some(matchesEntry) ?? false) ||
    (run.execution?.some(matchesEntry) ?? false)
  );
}

/**
 * Resolve a session's parent ID from the live store (when still on the same
 * connection) or cached session-family records under `endpoint`.
 */
export function knownParentSessionId(
  queryClient: QueryClient,
  endpoint: string,
  sessionId: string,
  readLiveStore: boolean,
): string | undefined {
  if (readLiveStore) {
    const parent = useLiveStore.getState().entities.sessions[sessionId]?.parent_session_id;
    if (parent) return parent;
  }
  const family = queryClient.getQueryData<
    readonly { id: string; parent_session_id?: string | null }[]
  >(queryKeys.sessionFamily(endpoint, sessionId));
  return family?.find((item) => item.id === sessionId)?.parent_session_id || undefined;
}

/**
 * Invalidate matching `task-flow` queries and ensure any in-flight first read
 * (`data === undefined`) is aborted and replaced rather than reused.
 *
 * In `@tanstack/query-core` 5.x, `query.fetch(..., { cancelRefetch: true })`
 * only cancels an in-flight fetch when `state.data !== undefined`; when
 * `state.data === undefined`, it returns the existing promise and clears
 * `isInvalidated` when that stale pre-restore response resolves.
 * Cancelling active uncached queries with `{ silent: true }` immediately before
 * `invalidateQueries` synchronously marks the old retryer rejected so the
 * subsequent refetch starts a fresh request and lets earlier callers piggyback
 * without surfacing `CancelledError`. Inactive/disabled/static uncached queries
 * will not be immediately refetched by `invalidateQueries`, so they are
 * cancelled with `{ revert: true }` to abort the stale read and return to idle.
 */
function invalidateAndReplaceFlowQueries(
  queryClient: QueryClient,
  filter: InvalidateQueryFilters,
  options: { throwOnError: boolean },
): Promise<void> {
  for (const query of queryClient.getQueryCache().findAll(filter)) {
    if (query.state.fetchStatus !== 'idle' && query.state.data === undefined) {
      if (query.isActive() && !query.isDisabled() && !query.isStatic()) {
        void query.cancel({ silent: true });
      } else {
        void query.cancel({ revert: true });
      }
    }
  }
  return queryClient.invalidateQueries(filter, {
    cancelRefetch: true,
    throwOnError: options.throwOnError,
  });
}

/**
 * Refresh settled or active `task-flow` queries for an exact parent handle, or
 * for the affected session and its known parent after a history restore/rewind.
 * Replaces held/stale pre-restore reads, including uncached first reads.
 */
export function invalidateFlowRunsForHistoryRestore(
  queryClient: QueryClient,
  scope: string,
  options: {
    sessionId?: string;
    parentSessionId?: string;
    flowHandle?: string;
    exactFlow?: { sessionId?: string; handle?: string };
    includeSelf?: boolean;
    throwOnError?: boolean;
  },
): Promise<unknown> {
  if (!scope) return Promise.resolve();
  const refetch = { throwOnError: Boolean(options.throwOnError) };
  if (options.parentSessionId && options.flowHandle) {
    return invalidateAndReplaceFlowQueries(
      queryClient,
      {
        queryKey: queryKeys.key('task-flow', scope, options.parentSessionId, options.flowHandle),
        exact: true,
      },
      refetch,
    );
  }
  const tasks: Promise<unknown>[] = [];
  const exactFlow =
    options.exactFlow?.sessionId && options.exactFlow.handle
      ? { sessionId: options.exactFlow.sessionId, handle: options.exactFlow.handle }
      : undefined;
  const exactFlowKey = exactFlow
    ? queryKeys.key('task-flow', scope, exactFlow.sessionId, exactFlow.handle)
    : undefined;
  const isExactFlowKey = (queryKey: readonly unknown[]) =>
    Boolean(
      exactFlowKey &&
        queryKey.length === exactFlowKey.length &&
        exactFlowKey.every((part, index) => queryKey[index] === part),
    );
  if (exactFlow && exactFlowKey) {
    tasks.push(
      invalidateAndReplaceFlowQueries(
        queryClient,
        {
          queryKey: exactFlowKey,
          exact: true,
        },
        refetch,
      ),
    );
  }
  if (options.sessionId && options.includeSelf !== false) {
    tasks.push(
      invalidateAndReplaceFlowQueries(
        queryClient,
        {
          queryKey: queryKeys.key('task-flow', scope, options.sessionId),
          ...(exactFlow && exactFlow.sessionId === options.sessionId
            ? { predicate: (query) => !isExactFlowKey(query.queryKey) }
            : {}),
        },
        refetch,
      ),
    );
  }
  const parentSessionIds = new Set<string>();
  if (options.parentSessionId && options.parentSessionId !== options.sessionId) {
    parentSessionIds.add(options.parentSessionId);
  }
  if (exactFlow && exactFlow.sessionId !== options.sessionId) {
    parentSessionIds.add(exactFlow.sessionId);
  }
  const childId = options.sessionId;
  for (const parentId of parentSessionIds) {
    tasks.push(
      invalidateAndReplaceFlowQueries(
        queryClient,
        {
          queryKey: queryKeys.key('task-flow', scope, parentId),
          predicate: (query) => {
            if (isExactFlowKey(query.queryKey)) return false;
            if (!childId) return false;
            const run = query.state.data as FlowRun | null | undefined;
            if (run === undefined) return query.state.fetchStatus !== 'idle';
            return run !== null && flowRunReferencesChild(queryClient, scope, run, childId);
          },
        },
        refetch,
      ),
    );
  }
  return Promise.all(tasks);
}

/**
 * Scoped refresh for the single parent Flow Run backing a mounted step/member
 * band, or a child canvas's displayed FlowRunCard plus genuinely affected parent
 * flow reads. Coalesces rapid triggers via React Query `cancelRefetch: true` and
 * ignores stale/cancelled completions across step, session, or connection
 * switches and unmount.
 */
export function useParentFlowRefresh(
  parentSessionId: string | undefined,
  flowHandle: string | undefined,
  childSessionId: string | undefined,
  targetId?: string,
  options?: {
    exactFlow?: { sessionId?: string; handle?: string };
    includeSelf?: boolean;
  },
) {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const exactFlowSessionId = options?.exactFlow?.sessionId;
  const exactFlowHandle = options?.exactFlow?.handle;
  const includeSelf = options?.includeSelf ?? false;
  const targetKey = `${scope}\0${parentSessionId ?? ''}\0${flowHandle ?? ''}\0${exactFlowSessionId ?? ''}\0${exactFlowHandle ?? ''}\0${includeSelf ? '1' : '0'}\0${targetId ?? ''}\0${childSessionId ?? ''}`;
  const generationRef = useRef(0);
  const [state, setState] = useState<{
    targetKey: string;
    isRefreshing: boolean;
    failed: boolean;
    error?: string;
  }>({ targetKey, isRefreshing: false, failed: false });

  if (state.targetKey !== targetKey) {
    setState({ targetKey, isRefreshing: false, failed: false });
  }

  useLayoutEffect(() => {
    generationRef.current += 1;
    return () => {
      generationRef.current += 1;
    };
  }, [targetKey]);

  const refresh = useCallback(() => {
    const hasExactFlow = Boolean(exactFlowSessionId && exactFlowHandle);
    if (!scope || (!parentSessionId && !hasExactFlow && !(includeSelf && childSessionId))) {
      return;
    }
    const generation = ++generationRef.current;
    setState({ targetKey, isRefreshing: true, failed: false });
    void invalidateFlowRunsForHistoryRestore(queryClient, scope, {
      sessionId: childSessionId,
      parentSessionId,
      flowHandle,
      exactFlow:
        exactFlowSessionId && exactFlowHandle
          ? { sessionId: exactFlowSessionId, handle: exactFlowHandle }
          : undefined,
      includeSelf,
      throwOnError: true,
    })
      .then(() => {
        if (generationRef.current !== generation) return;
        setState((current) =>
          current.targetKey === targetKey
            ? { targetKey, isRefreshing: false, failed: false }
            : current,
        );
      })
      .catch((error: unknown) => {
        if (generationRef.current !== generation) return;
        if (isCancelledError(error)) {
          setState((current) =>
            current.targetKey === targetKey
              ? { targetKey, isRefreshing: false, failed: false }
              : current,
          );
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        setState((current) =>
          current.targetKey === targetKey
            ? { targetKey, isRefreshing: false, failed: true, error: message }
            : current,
        );
      });
  }, [
    childSessionId,
    exactFlowHandle,
    exactFlowSessionId,
    flowHandle,
    includeSelf,
    parentSessionId,
    queryClient,
    scope,
    targetKey,
  ]);

  const current = state.targetKey === targetKey ? state : undefined;
  return {
    refresh,
    isRefreshing: current?.isRefreshing ?? false,
    failed: current?.failed ?? false,
    error: current?.error,
  };
}

/**
 * The flow run checkpointed under one task, re-read while it runs so the workflow,
 * its proposals and any stall appear as the task layer records them.
 */
export function useFlowRun(
  sessionId: string,
  handle: string,
  enabled = true,
  options?: { keepWhileRunning?: boolean },
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  const queryKey = queryKeys.key('task-flow', scope, sessionId, handle);
  const cached = options?.keepWhileRunning
    ? queryClient.getQueryData<FlowRun | null>(queryKey)
    : undefined;
  const keepAlive = Boolean(cached && flowRunActive(cached));
  return useQuery({
    queryKey,
    enabled: Boolean(sessionId && handle) && (enabled || keepAlive),
    queryFn: ({ signal }) => repository.taskFlow(sessionId, handle, signal),
    refetchInterval: (query) =>
      query.state.data && flowRunActive(query.state.data) ? FLOW_RUN_POLL_MS : false,
  });
}

/** The assignment a person's message was delivered into: its flow run's handle. */
export function useMessageAssignment(sessionId: string, messageId: string, enabled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('message-assignment', scope, sessionId, messageId),
    enabled: Boolean(sessionId && messageId) && enabled,
    queryFn: ({ signal }) => repository.messageAssignment(sessionId, messageId, signal),
    // Confirmed just after the message is accepted: ask again until it is.
    refetchInterval: (query) => (query.state.data ? false : FLOW_RUN_POLL_MS),
  });
}

/**
 * The task behind a flow handle, read only when that task has no flow checkpoint.
 * A flow refused before it wrote one (a limit hit on its first call) is then shown
 * from the task's own terminal state. Re-read until the task settles.
 */
export function useFlowTaskRecord(sessionId: string, handle: string, enabled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('flow-task-record', scope, sessionId, handle),
    enabled: Boolean(sessionId && handle) && enabled,
    queryFn: ({ signal }) => repository.agentTask(handle, signal),
    refetchInterval: (query) =>
      query.state.data && !settledTaskStatus(query.state.data) ? FLOW_RUN_POLL_MS : false,
  });
}

/** Open the conversation behind a task handle (a workflow step, a council member, the flow). */
export function useOpenTaskHandle(
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void,
) {
  const repository = useRepository();
  const { captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  return useMutation({
    onMutate: captureOrigin,
    mutationFn: async ({ handle }: { handle: string; target: SubagentOpenTarget }) =>
      agentTaskToSubagent(await repository.agentTask(handle)),
    onSuccess: (subagent, { target }, origin) => {
      if (!canApplyLiveUi(origin)) return;
      onOpenSubagent(subagent, target);
    },
  });
}

/** When a flow's task started and, once it settled, when it last changed. Unit: epoch milliseconds. */
export interface FlowTaskTime {
  startedAt: number;
  settledAt?: number;
}

/**
 * Start and end times of the tasks a flow started, read from each task's
 * record. A task is read again when it settles, so a finished step shows how
 * long it took and a running one how long it has run.
 */
export function useFlowTaskTimes(
  tasks: readonly { handle?: string; settled: boolean }[],
): ReadonlyMap<string, FlowTaskTime> {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const rows = tasks.filter((task): task is { handle: string; settled: boolean } =>
    Boolean(task.handle),
  );
  const results = useQueries({
    queries: rows.map((task) => ({
      queryKey: queryKeys.key('flow-task-time', scope, task.handle, task.settled),
      queryFn: ({ signal }: { signal: AbortSignal }) => repository.agentTask(task.handle, signal),
      staleTime: Infinity,
    })),
  });
  const times = new Map<string, FlowTaskTime>();
  rows.forEach((task, index) => {
    const record = results[index]?.data;
    const startedAt = Date.parse(record?.created_at ?? '');
    if (!record || Number.isNaN(startedAt)) return;
    const updatedAt = Date.parse(record.updated_at);
    times.set(task.handle, {
      startedAt,
      ...(task.settled && !Number.isNaN(updatedAt) ? { settledAt: updatedAt } : {}),
    });
  });
  return times;
}

/**
 * What a run's step was given: its task's full assignment text, read from the task
 * index of the conversation that started the run. ``''`` when it was not recorded.
 * The input never changes, so it is read once.
 */
export function useFlowTaskInput(
  sessionId: string | undefined,
  handle: string | undefined,
  enabled: boolean,
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('flow-task-input', scope, sessionId ?? '', handle ?? ''),
    enabled: Boolean(sessionId && handle) && enabled,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const task = await repository.taskInput(sessionId!, handle!, signal);
      return (task?.description ?? '').trim();
    },
  });
}

const NO_QUESTIONS: FlowQuestion[] = [];

/**
 * The approval questions a workflow run asked (a fork's, an added step's) with
 * the answers, read from the session that started it and its descendants. Read
 * only for a run that can ask, and again while it runs.
 */
export function useFlowQuestions(
  sessionId: string,
  run: FlowRun | null | undefined,
  enabled = true,
): FlowQuestion[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const asks = Boolean(run && runAsksQuestions(run));
  const active = Boolean(run && flowRunActive(run));
  const questions = useQuery({
    queryKey: queryKeys.key('flow-questions', scope, sessionId),
    enabled: Boolean(sessionId) && asks && enabled,
    queryFn: ({ signal }) => repository.flowQuestions(sessionId, signal),
    refetchInterval: active ? FLOW_RUN_POLL_MS : false,
  });
  if (!run || !questions.data) return NO_QUESTIONS;
  return runQuestions(run, questions.data);
}

/**
 * The child session behind a task (a workflow step, a fork), read when
 * `enabled`; empty until known.
 */
export function useTaskChildSession(handle: string | undefined, enabled = true): string {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const task = useQuery({
    queryKey: queryKeys.key('task-child-session', scope, handle ?? ''),
    enabled: Boolean(handle) && enabled,
    staleTime: Infinity,
    queryFn: async ({ signal }) => (await repository.agentTask(handle!, signal)).child_session_id,
  });
  return task.data ?? '';
}

/**
 * A run record's child session: polled while the run is live and its child
 * not yet known, so a queued subagent's conversation appears once it starts.
 */
export function useRunChildSession(
  handle: string | undefined,
  enabled: boolean,
  live: boolean,
): { child: string; pending: boolean; failed: boolean } {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const task = useQuery({
    queryKey: queryKeys.key('run-child-session', scope, handle ?? ''),
    enabled: Boolean(handle) && enabled,
    queryFn: async ({ signal }) => (await repository.agentTask(handle!, signal)).child_session_id,
    refetchInterval: (query) => (live && !query.state.data ? FLOW_RUN_POLL_MS : false),
    retry: false,
  });
  return { child: task.data ?? '', pending: task.isPending, failed: task.isError };
}
