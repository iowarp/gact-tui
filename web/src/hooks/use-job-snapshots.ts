import type { TaskSnapshot, ToolInvocation } from '@clio/core/v3';
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { PresentationNavigation } from '@/components/clio/presentation-navigation';
import { useRepository } from '@/hooks/use-repository';
import {
  jobFromResource,
  jobFromTask,
  jobKey,
  jobNeverSubmitted,
  jobResourceUri,
  jobsFromToolOutput,
  latestJobs,
  type JobSnapshot,
} from '@/lib/job-snapshot';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { serverResourceQueryKey } from '@/lib/server-resource';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

/** How often a job card still in flight rereads its task's snapshot. */
const JOB_POLL_MS = 5_000;
/**
 * How often a job whose task has ended rereads its card when no update reaches
 * it, as for a conversation that is not open. An open one hears each update.
 */
const JOB_RESOURCE_POLL_MS = 30_000;

export interface TaskJob {
  task: TaskSnapshot;
  job: JobSnapshot;
}

/** A task by its conversation and handle, the address its latest status is read at. */
interface TaskRef {
  sessionId: string;
  handle: string;
}

function refKey(ref: TaskRef): string {
  return `${ref.sessionId}\u0000${ref.handle}`;
}

/** The open tasks the job list has seen per connection scope, kept so a job that ended stays listed. */
const FOLLOWED_STORAGE_PREFIX = 'clio.jobs.followed.v2:';
const FOLLOWED_LIMIT = 20;

function followedStorageKey(scope: string): string {
  return `${FOLLOWED_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function readFollowed(scope: string): TaskRef[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(followedStorageKey(scope)) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (entry): entry is TaskRef =>
          typeof entry?.sessionId === 'string' && typeof entry?.handle === 'string',
      )
      .slice(-FOLLOWED_LIMIT);
  } catch {
    return [];
  }
}

function writeFollowed(scope: string, refs: TaskRef[]): void {
  try {
    const key = followedStorageKey(scope);
    if (refs.length === 0 && localStorage.getItem(key) === null) return;
    localStorage.setItem(key, JSON.stringify(refs.slice(-FOLLOWED_LIMIT)));
  } catch {
    // Storage may be full or disabled; the list still follows jobs for this page.
  }
}

function taskJobs(tasks: Iterable<TaskSnapshot | null | undefined>): TaskJob[] {
  const found: TaskJob[] = [];
  for (const task of tasks) {
    const job = task ? jobFromTask(task) : null;
    if (task && job) found.push({ task, job });
  }
  return found;
}

function combineTaskJobs(results: UseQueryResult<TaskSnapshot | null>[]): TaskJob[] {
  return taskJobs(results.map((result) => result.data));
}

/** How many of the newest MCP tasks the job lists read. */
const RECENT_TASKS = 50;

/**
 * Jobs the agent's newest MCP tasks carry in their status, reread while `live`.
 * Reading the newest rather than only the open ones keeps a job whose task
 * settled while no list was mounted, such as a service that became ready.
 */
function useRecentTaskJobs(live: boolean, enabled = true): TaskJob[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const query = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'jobs', 'recent'),
    queryFn: ({ signal }) =>
      repository.queryTasks({ kind: 'MCP', order: 'newest', limit: RECENT_TASKS }, signal),
    enabled,
    refetchInterval: live ? JOB_POLL_MS : false,
  });
  return useMemo(() => taskJobs(query.data?.tasks ?? []), [query.data]);
}

/**
 * Jobs the newest MCP tasks of one conversation carry, reread while `live`. A
 * task names the call it runs for, so its card finds its row even when the
 * call's record does not carry the task.
 */
function useSessionTaskJobs(sessionId: string | undefined, live: boolean, enabled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const query = useQuery({
    queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'jobs', 'session', sessionId ?? ''),
    queryFn: ({ signal }) =>
      repository.sessionTasks(sessionId!, { kind: 'MCP', limit: RECENT_TASKS }, signal),
    enabled: enabled && Boolean(sessionId),
    // An open task can still gain or change its job, even when no call shows it running.
    refetchInterval: (query) =>
      live || query.state.data?.tasks.some((task) => !task.terminal_at) ? JOB_POLL_MS : false,
  });
  return useMemo(() => taskJobs(query.data?.tasks ?? []), [query.data]);
}

/** Each task's latest status by handle, reread until the task settles. */
function useTaskRefJobs(refs: TaskRef[]): TaskJob[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQueries({
    queries: refs.map((ref) => ({
      queryKey: queryKeys.key('tasks', settings.endpoint, scope, 'job', ref.sessionId, ref.handle),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        repository.sessionTask(ref.sessionId, ref.handle, signal),
      refetchInterval: (query: { state: { data: TaskSnapshot | null | undefined } }) =>
        query.state.data === null || query.state.data?.terminal_at ? false : JOB_POLL_MS,
      staleTime: (query: { state: { data: TaskSnapshot | null | undefined } }) =>
        query.state.data === null || query.state.data?.terminal_at ? Infinity : 0,
    })),
    combine: combineTaskJobs,
  });
}

export function jobInFlight(job: JobSnapshot): boolean {
  return job.phase !== 'ended' && job.phase !== 'planned';
}

/** A job's card on the server that runs it, read in the conversation that mounts it. */
interface JobResourceRef {
  sessionId: string;
  namespace: string;
  uri: string;
}

function resourceKey(ref: JobResourceRef): string {
  return `${ref.sessionId}\u0000${ref.namespace}\u0000${ref.uri}`;
}

/** A job some conversation showed, with the conversation it showed in. */
interface SeenJob {
  sessionId: string;
  job: JobSnapshot;
}

/**
 * The jobs still in flight that no open task follows: a service whose task
 * completed once it was ready, a task whose server lost its address, or a job
 * only a call's result carried. Nothing else updates them, so the card is
 * followed on the server that runs it: the task's own server, else the one the
 * conversation's other jobs came from, else any server a job came from.
 */
function jobResourceRefs(found: TaskJob[], seen: SeenJob[] = []): JobResourceRef[] {
  const bySession = new Map<string, string>();
  let anyServer: string | undefined;
  for (const { task } of found) {
    const server = task.backend?.server;
    if (!server) continue;
    anyServer ??= server;
    if (!bySession.has(task.owner.session_id)) bySession.set(task.owner.session_id, server);
  }
  const newest = new Map(
    latestJobs([...found.map(({ job }) => job), ...seen.map(({ job }) => job)]).map((job) => [
      jobKey(job),
      job,
    ]),
  );
  const followedByTask = new Set(
    found.filter(({ task }) => !task.terminal_at).map(({ job }) => jobKey(job)),
  );
  const refs = new Map<string, JobResourceRef>();
  const follow = (sessionId: string, job: JobSnapshot, server?: string) => {
    const latest = newest.get(jobKey(job)) ?? job;
    if (followedByTask.has(jobKey(job)) || !jobInFlight(latest)) return;
    const namespace = server || bySession.get(sessionId) || anyServer;
    if (!namespace) return;
    const uri = jobResourceUri(latest);
    if (!uri) return;
    const ref = { sessionId, namespace, uri };
    refs.set(resourceKey(ref), ref);
  };
  for (const { task, job } of found) follow(task.owner.session_id, job, task.backend?.server);
  for (const { sessionId, job } of seen) follow(sessionId, job);
  return [...refs.values()];
}

function combineResourceJobs(
  results: UseQueryResult<JobSnapshot | null>[],
): (JobSnapshot | null)[] {
  return results.map((result) => result.data ?? null);
}

/** Holds one watch per resource while `refs` lists it, and lets each go after. */
function useWatchedResources(refs: JobResourceRef[]): void {
  const repository = useRepository();
  const holder = useId();
  const held = useRef(new Map<string, JobResourceRef>());
  const wanted = refs.map(resourceKey).join('\u0001');
  const latest = useRef(refs);
  useEffect(() => {
    latest.current = refs;
  });
  useEffect(() => {
    const next = new Map(latest.current.map((ref) => [resourceKey(ref), ref]));
    const change = (ref: JobResourceRef, watching: boolean) =>
      void repository
        .watchSessionServerResource(ref.sessionId, ref.namespace, ref.uri, { holder, watching })
        .catch(() => undefined);
    for (const [key, ref] of next) if (!held.current.has(key)) change(ref, true);
    for (const [key, ref] of held.current) if (!next.has(key)) change(ref, false);
    held.current = next;
  }, [repository, holder, wanted]);
  useEffect(
    () => () => {
      for (const ref of held.current.values()) {
        void repository
          .watchSessionServerResource(ref.sessionId, ref.namespace, ref.uri, {
            holder,
            watching: false,
          })
          .catch(() => undefined);
      }
      held.current = new Map();
    },
    [repository, holder],
  );
}

/**
 * The newest cards of the jobs whose task ended while the job ran on: read
 * from the job's resource, reread on each update the server announces and
 * slowly without one, until the card says the job ended.
 */
function useJobResources(found: TaskJob[], seen?: SeenJob[]): JobSnapshot[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const refs = useMemo(() => jobResourceRefs(found, seen), [found, seen]);
  const jobs = useQueries({
    queries: refs.map((ref) => ({
      queryKey: serverResourceQueryKey(
        settings.endpoint,
        scope,
        ref.sessionId,
        ref.namespace,
        ref.uri,
      ),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        jobFromResource(
          await repository.readSessionServerResource(ref.sessionId, ref.namespace, ref.uri, signal),
        ),
      refetchInterval: (query: { state: { data: JobSnapshot | null | undefined } }) =>
        query.state.data && !jobInFlight(query.state.data) ? false : JOB_RESOURCE_POLL_MS,
      retry: false,
    })),
    combine: combineResourceJobs,
  });
  useWatchedResources(refs.filter((_, index) => !jobs[index] || jobInFlight(jobs[index]!)));
  return useMemo(() => latestJobs(jobs), [jobs]);
}

/** The transcript row a call shows under: its outermost caller (a run_code script). */
function topLevelId(tools: Readonly<Record<string, ToolInvocation>>, call: ToolInvocation): string {
  let current = call;
  for (let depth = 0; current.parent_call_id && depth < 8; depth += 1) {
    const parent = tools[current.parent_call_id];
    if (!parent) return current.parent_call_id;
    current = parent;
  }
  return current.id;
}

interface SessionJobs {
  /** Each operation's latest snapshot from the conversation's call results. */
  jobs: JobSnapshot[];
  /** The row each operation's card shows under: the first call that carried it. */
  owners: Map<string, string>;
  /** Call ids and task handles in the conversation, by their row. */
  rowOf: Map<string, string>;
  /** The tasks the conversation's calls run as, each read by handle for its job. */
  taskRefs: TaskRef[];
  /** Whether a task-backed call is still running (it can gain a job before its result). */
  taskRunning: boolean;
}

const EMPTY_TOOLS: Record<string, ToolInvocation> = {};
const EMPTY_JOB_ROWS = new Map<string, JobSnapshot[]>();
const EMPTY_SESSION_JOBS: SessionJobs = {
  jobs: [],
  owners: new Map<string, string>(),
  rowOf: new Map<string, string>(),
  taskRefs: [],
  taskRunning: false,
};

const sessionJobsCache = new WeakMap<
  Readonly<Record<string, ToolInvocation>>,
  Map<string, SessionJobs>
>();

function sessionJobs(
  tools: Readonly<Record<string, ToolInvocation>>,
  sessionId: string | undefined,
): SessionJobs {
  if (!sessionId) return EMPTY_SESSION_JOBS;
  let bySession = sessionJobsCache.get(tools);
  if (bySession) {
    const cached = bySession.get(sessionId);
    if (cached) return cached;
  } else {
    bySession = new Map<string, SessionJobs>();
    sessionJobsCache.set(tools, bySession);
  }
  const calls = Object.values(tools)
    .filter((call) => call.session_id === sessionId)
    .sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''));
  const owners = new Map<string, string>();
  const rowOf = new Map<string, string>();
  const found: JobSnapshot[] = [];
  const taskRefs: TaskRef[] = [];
  let taskRunning = false;
  for (const call of calls) {
    const row = topLevelId(tools, call);
    rowOf.set(call.id, row);
    if (call.execution_task) {
      taskRefs.push({ sessionId, handle: call.execution_task.handle });
      rowOf.set(call.execution_task.handle, row);
      if (call.state === 'running' || call.state === 'pending') taskRunning = true;
    }
    for (const job of jobsFromToolOutput(call.output)) {
      if (!owners.has(jobKey(job))) owners.set(jobKey(job), row);
      found.push(job);
    }
  }
  const computed: SessionJobs = {
    jobs: latestJobs(found),
    owners,
    rowOf,
    taskRefs,
    taskRunning,
  };
  bySession.set(sessionId, computed);
  return computed;
}

interface SessionJobRowsContextValue {
  sessionId: string | undefined;
  rows: Map<string, JobSnapshot[]>;
}

const SessionJobRowsContext = createContext<SessionJobRowsContextValue | null>(null);

function useSessionJobRowsComputed(
  sessionId: string | undefined,
  enabled: boolean,
): Map<string, JobSnapshot[]> {
  const activeSessionId = enabled ? sessionId : undefined;
  const provided = useContext(PresentationNavigation)?.tools;
  const live = useLiveStore((state) =>
    activeSessionId && !provided ? state.entities.tools : EMPTY_TOOLS,
  );
  const tools = activeSessionId ? (provided ?? live) : EMPTY_TOOLS;
  const session = useMemo(() => sessionJobs(tools, activeSessionId), [tools, activeSessionId]);
  const following = session.taskRunning || session.jobs.some(jobInFlight);
  const byHandle = useTaskRefJobs(session.taskRefs);
  const open = useSessionTaskJobs(activeSessionId, following, session.rowOf.size > 0);
  const seen = useMemo(
    () => (activeSessionId ? session.jobs.map((job) => ({ sessionId: activeSessionId, job })) : []),
    [session, activeSessionId],
  );
  const combinedTasks = useMemo(() => [...byHandle, ...open], [byHandle, open]);
  const fromResources = useJobResources(combinedTasks, seen);
  return useMemo(() => {
    if (!activeSessionId) return EMPTY_JOB_ROWS;
    const owners = new Map(session.owners);
    const fromTasks: JobSnapshot[] = [];
    for (const { task, job } of combinedTasks) {
      const row =
        session.rowOf.get(task.invocation_id) ??
        session.rowOf.get(task.handle) ??
        (owners.has(jobKey(job)) ? owners.get(jobKey(job)) : undefined);
      if (!row) continue;
      if (!owners.has(jobKey(job))) owners.set(jobKey(job), row);
      fromTasks.push(job);
    }
    const rows = new Map<string, JobSnapshot[]>();
    for (const job of latestJobs([...session.jobs, ...fromTasks, ...fromResources])) {
      const row = owners.get(jobKey(job));
      // A planned job's card belongs to the question that asks to submit it.
      if (row && job.phase !== 'planned' && !jobNeverSubmitted(job))
        rows.set(row, [...(rows.get(row) ?? []), job]);
    }
    return rows;
  }, [activeSessionId, session, combinedTasks, fromResources]);
}

/**
 * Provides one shared job-row index for an entire conversation so every
 * `ConversationTurn` and `ClioToolInvocation` reads from context instead of
 * mounting its own store subscription, task queries, and resource watches.
 */
export function SessionJobRowsProvider({
  sessionId,
  children,
}: {
  sessionId: string | undefined;
  children: ReactNode;
}) {
  const rows = useSessionJobRowsComputed(sessionId, Boolean(sessionId));
  const value = useMemo(() => ({ sessionId, rows }), [sessionId, rows]);
  return createElement(SessionJobRowsContext.Provider, { value }, children);
}

/**
 * A conversation's jobs by the transcript row their card shows under: each
 * operation goes to the row whose call (or a script's nested call) carried it
 * first, at its latest revision across later results and the live snapshot of
 * the task it runs as.
 */
export function useSessionJobRows(sessionId: string | undefined): Map<string, JobSnapshot[]> {
  const shared = useContext(SessionJobRowsContext);
  const canUseShared = Boolean(shared && (!sessionId || shared.sessionId === sessionId));
  const computed = useSessionJobRowsComputed(sessionId, Boolean(sessionId) && !canUseShared);
  if (!sessionId) return EMPTY_JOB_ROWS;
  return canUseShared && shared ? shared.rows : computed;
}

const NO_JOBS: JobSnapshot[] = [];

/** The jobs whose card shows under one transcript row. */
export function useToolJobs(tool: ToolInvocation): JobSnapshot[] {
  return useSessionJobRows(tool.session_id).get(tool.id) ?? NO_JOBS;
}
/**
 * Every job the person can see: the latest results the loaded conversations
 * carry and the live snapshots of the agent's MCP tasks, one per operation. An
 * open task stays followed by handle after it settles, so its card ends.
 */
export function useAllJobs(): JobSnapshot[] {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const tools = useLiveStore((state) => state.entities.tools);
  const seen = useMemo(
    () =>
      Object.values(tools).flatMap((call) => {
        const sessionId = call.session_id;
        return sessionId ? jobsFromToolOutput(call.output).map((job) => ({ sessionId, job })) : [];
      }),
    [tools],
  );
  const fromCalls = useMemo(() => latestJobs(seen.map(({ job }) => job)), [seen]);
  const open = useRecentTaskJobs(true);
  const [followedState, setFollowedState] = useState<{ scope: string; refs: TaskRef[] }>(() => ({
    scope,
    refs: readFollowed(scope),
  }));
  const currentFollowed = followedState.scope === scope ? followedState.refs : readFollowed(scope);
  const openCandidates: TaskRef[] = [];
  const openSeen = new Set<string>();
  for (const { task } of open) {
    const ref = { sessionId: task.owner.session_id, handle: task.handle };
    const key = refKey(ref);
    if (openSeen.has(key)) continue;
    openSeen.add(key);
    openCandidates.push(ref);
    if (openCandidates.length >= FOLLOWED_LIMIT) break;
  }
  const known = new Set(currentFollowed.map(refKey));
  const unseen = openCandidates.filter((ref) => !known.has(refKey(ref)));
  const followed = unseen.length
    ? [
        ...currentFollowed.filter((ref) => !openSeen.has(refKey(ref))),
        ...openCandidates,
      ].slice(-FOLLOWED_LIMIT)
    : currentFollowed;
  if (followedState.scope !== scope || unseen.length > 0) {
    setFollowedState({ scope, refs: followed });
  }
  useEffect(() => {
    if (followedState.scope !== scope) return;
    writeFollowed(scope, followedState.refs);
  }, [followedState, scope]);
  const refs = useMemo(() => {
    const all = new Map(followed.map((ref) => [refKey(ref), ref]));
    for (const call of Object.values(tools)) {
      if (!call.execution_task || !call.session_id) continue;
      const ref = { sessionId: call.session_id, handle: call.execution_task.handle };
      all.set(refKey(ref), ref);
    }
    return [...all.values()];
  }, [followed, tools]);
  const byHandle = useTaskRefJobs(refs);
  const fromResources = useJobResources(
    useMemo(() => [...byHandle, ...open], [byHandle, open]),
    seen,
  );
  return useMemo(
    () =>
      latestJobs([...fromCalls, ...[...byHandle, ...open].map(({ job }) => job), ...fromResources])
        .filter((job) => !jobNeverSubmitted(job))
        .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? '')),
    [fromCalls, byHandle, open, fromResources],
  );
}
