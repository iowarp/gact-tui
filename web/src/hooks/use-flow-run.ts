import { flowRunActive, type FlowRun, type SubagentRun } from '@clio/core/v3';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { agentTaskToSubagent } from '@/lib/session-agent-tasks';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import type { SubagentOpenTarget } from '@/components/clio/subagent-card';
import {
  runAsksQuestions,
  runQuestions,
  type FlowQuestion,
} from '@/components/clio/flow-run-edits';
import { settledTaskStatus } from '@/components/clio/flow-run-presentation';

/** Cadence for re-reading a running flow. Unit: milliseconds. */
export const FLOW_RUN_POLL_MS = 2_000;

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
 * The final answer of the conversation behind a flow's task (a council
 * member's view, an arena entry): its last assistant message's last text.
 * Read only when `enabled`, since it loads that conversation.
 */
export function useFlowTaskAnswer(handle: string | undefined, enabled: boolean, settled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('flow-task-answer', scope, handle ?? '', settled),
    enabled: Boolean(handle) && enabled,
    staleTime: settled ? Infinity : 5_000,
    queryFn: async ({ signal }) => {
      const task = await repository.agentTask(handle!, signal);
      if (!task.child_session_id) return '';
      // The answer is the newest assistant text: the tail page holds it.
      const transcript = await repository.transcript(task.child_session_id, signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
      });
      const last = transcript.messages.filter((message) => message.role === 'assistant').at(-1);
      const texts =
        last?.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])) ?? [];
      return (texts.at(-1) ?? '').trim();
    },
  });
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
