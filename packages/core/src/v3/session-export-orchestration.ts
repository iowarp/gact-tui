import { TransportError, cursorPageQuery } from './transport.js';
import { flowQuestionsPath } from './flow-run-domain.js';
import { studyCitedCalls, transformRecordPath } from './transform-record.js';

/**
 * What an export records of how a session ran, beside its transcript: the
 * session record, its task rows (the Work view's direct children, flows among
 * them), the Work ledger, every flow run's checkpoint view with the task record
 * of each call (so a step opens its answer and conversation), the questions
 * its flows asked with their answers, and the study the session belongs to
 * with the record of every call the study cites. Each read uses the exact path
 * the live views use, so the offline viewer replays them through the same
 * components.
 */

/** One captured read (GET when `body` is omitted, read-only POST when supplied). */
export type OrchestrationRead = (path: string, body?: unknown) => Promise<unknown>;

/** A study already captured under one session, by every branch it covers. */
export type CapturedStudies = Map<string, string>;

/** What an export has already captured across its sessions, so each read is stored once. */
export interface CapturedOrchestration {
  studies: CapturedStudies;
  /** The `call_id`s whose transform record is captured. */
  transforms: Set<string>;
  /** Service-wide reads already captured once for the export. */
  globals?: Set<string>;
  /** Workspaces whose file/resource/source listings are already captured. */
  workspaces?: Set<string>;
  /** Task handles whose observation logs are already captured. */
  taskLogs?: Set<string>;
  /** Remote relay logs already pulled (`operation_id::path`). */
  remoteLogs?: Set<string>;
}

const MAX_FLOW_DEPTH = 8;
const MAX_TASK_QUERY_PAGES = 10;
const MAX_OBSERVE_LOG_PAGES = 8;
const MAX_ARTIFACT_PAGES = 5;
const RELAY_JOB_META_KEY = 'io.iowarp.clio-relay/job';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function relayJobFromTask(task: Record<string, unknown>): Record<string, unknown> | undefined {
  const fromMeta = (container: unknown) => {
    const bag = record(container);
    return bag ? record(bag[RELAY_JOB_META_KEY]) : undefined;
  };
  return (
    fromMeta(task.metadata) ??
    fromMeta(record(task.metadata)?._meta) ??
    fromMeta(task.progress)
  );
}

/** The path the live task rows read, page by page (`asyncProcessesPage`, direct children). */
export function sessionTaskRowsPath(sessionId: string, cursor?: string): string {
  const query = cursorPageQuery({ cursor });
  query.set('include_descendants', 'false');
  return `/v1/sessions/${encodeURIComponent(sessionId)}/async-processes?${query}`;
}

/** The path used to capture a session's full task tree (newest first). */
export function sessionTaskTreePath(sessionId: string, cursor?: string): string {
  const query = new URLSearchParams({
    scope: 'tree',
    order: 'newest',
    limit: '200',
  });
  if (cursor) query.set('cursor', cursor);
  return `/v1/sessions/${encodeURIComponent(sessionId)}/tasks/query?${query}`;
}

/**
 * Capture one session's orchestration. A read that fails is recorded as the
 * response it was (so the viewer answers it the same way); failures other than
 * "not found" are reported through `fail`. `alias` records that a path answers
 * exactly as an already-captured one, so a study read by each of its branches
 * is stored once.
 */
export async function captureSessionOrchestration(
  read: OrchestrationRead,
  sessionId: string,
  captured: CapturedOrchestration,
  fail: (path: string, message: string) => void,
  alias: (path: string, sameAs: string) => void,
): Promise<void> {
  const prefix = `/v1/sessions/${encodeURIComponent(sessionId)}`;
  const globals = (captured.globals ??= new Set());
  const workspaces = (captured.workspaces ??= new Set());
  const taskLogs = (captured.taskLogs ??= new Set());
  const remoteLogs = (captured.remoteLogs ??= new Set());

  const attempt = async (path: string, body?: unknown): Promise<unknown> => {
    try {
      return await read(path, body);
    } catch (error) {
      if (!(error instanceof TransportError && (error.status === 404 || error.status === 501)))
        fail(path, error instanceof Error ? error.message : String(error));
      return undefined;
    }
  };
  const attemptOnce = async (path: string): Promise<unknown> => {
    if (globals.has(path)) return undefined;
    globals.add(path);
    return attempt(path);
  };

  // Service-wide catalogs shared by Agent, Runs, and Sources views.
  await attemptOnce('/v1/capabilities');
  await attemptOnce('/v1/plugins');
  await attemptOnce('/v1/agents');
  await attemptOnce('/v1/workspaces');
  await attemptOnce('/v1/compute/sites');

  const sessionRecord = record(await attempt(prefix));
  const workspaceId = text(sessionRecord?.workspace_id);
  if (workspaceId && !workspaces.has(workspaceId)) {
    workspaces.add(workspaceId);
    const wsPrefix = `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
    await attempt(`${wsPrefix}/files?include_hidden=true&exclude_service_storage=false`);
    await attempt(`${wsPrefix}/resources`);
    await attempt(`${wsPrefix}/sources`);
  }

  await attempt(`${prefix}/work?cursor=0`);
  await attempt(`${prefix}/agent`);
  await attempt(`${prefix}/diffs`);
  await attempt(`${prefix}/plugin-tabs`);

  // Session artifacts listing (produced + used) for the Artifacts tab.
  let artifactCursor: string | undefined;
  const seenArtifactCursors = new Set<string>();
  for (let pageIndex = 0; pageIndex < MAX_ARTIFACT_PAGES; pageIndex += 1) {
    const query = new URLSearchParams({
      include_children: 'true',
      include_used: 'true',
      limit: '200',
      scope: 'active',
    });
    if (artifactCursor) query.set('before', artifactCursor);
    const path = `${prefix}/artifacts?${query}`;
    const rawPage = await attempt(path);
    const page = record(rawPage);
    if (rawPage !== undefined && page?.scope !== 'active') {
      fail(
        path,
        typeof page?.scope === 'string'
          ? `Session artifacts returned scope "${page.scope}" for requested scope "active".`
          : 'Session artifacts did not confirm requested scope "active".',
      );
      break;
    }
    artifactCursor = text(page?.next_cursor) || undefined;
    if (!artifactCursor || seenArtifactCursors.has(artifactCursor)) break;
    seenArtifactCursors.add(artifactCursor);
  }

  const { studies, transforms } = captured;
  const covered = studies.get(sessionId);
  if (covered) alias(`${prefix}/science-log`, covered);
  else {
    const study = record(await attempt(`${prefix}/science-log`));
    if (study?.in_study === true && Array.isArray(study.branches))
      for (const branch of study.branches) {
        const id = text(record(branch)?.session_id);
        if (id && id !== sessionId && !studies.has(id)) studies.set(id, `${prefix}/science-log`);
      }
    // Every call the study cites: what it ran, where, and the files it read and wrote.
    if (study?.in_study === true && Array.isArray(study.entries))
      for (const call of studyCitedCalls(study.entries)) {
        if (transforms.has(call)) continue;
        transforms.add(call);
        await attempt(transformRecordPath(call));
      }
  }

  // Full task tree (relay jobs, child jobs, shell, subagents, questions, flows).
  const treeTasks: Record<string, unknown>[] = [];
  const seenTaskCursors = new Set<string>();
  let taskCursor: string | undefined;
  for (let pageIndex = 0; pageIndex < MAX_TASK_QUERY_PAGES; pageIndex += 1) {
    const page = record(await attempt(sessionTaskTreePath(sessionId, taskCursor)));
    const rows = Array.isArray(page?.tasks) ? page.tasks : [];
    for (const row of rows) {
      const task = record(row);
      if (task) treeTasks.push(task);
    }
    taskCursor = text(page?.cursor) || undefined;
    if (!taskCursor || seenTaskCursors.has(taskCursor)) break;
    seenTaskCursors.add(taskCursor);
  }

  const flows: string[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = record(await attempt(sessionTaskRowsPath(sessionId, cursor)));
    for (const row of Array.isArray(page?.processes) ? page.processes : []) {
      const task = record(row);
      const handle = text(task?.handle) || text(task?.handle_id) || text(task?.id);
      // A row whose child runs a flow program (not the plain `react` agent loop):
      // the railroad reads that flow's run.
      const flow = record(task?.flow);
      if (handle && flow && text(flow.id) !== 'react') flows.push(handle);
    }
    cursor = text(page?.cursor) || undefined;
    if (cursor && seenCursors.has(cursor)) break;
    if (cursor) seenCursors.add(cursor);
  } while (cursor);

  const visited = new Set<string>();
  const tasks = new Set<string>();
  const captureFlow = async (handle: string, depth: number): Promise<void> => {
    if (visited.has(handle) || depth > MAX_FLOW_DEPTH) return;
    visited.add(handle);
    const run = record(await attempt(`${prefix}/tasks/${encodeURIComponent(handle)}/flow`));
    if (!run) return;
    const handles = new Set<string>([handle, text(run.root_handle)]);
    const nested: string[] = [];
    for (const call of Array.isArray(run.calls) ? run.calls : []) {
      const row = record(call);
      handles.add(text(row?.handle));
      if (text(row?.kind) === 'flow' && text(row?.handle)) nested.push(text(row?.handle));
    }
    const view = record(run.view);
    for (const list of [view?.steps, view?.forks])
      for (const step of Array.isArray(list) ? list : []) handles.add(text(record(step)?.handle));
    for (const stage of Array.isArray(run.execution) ? run.execution : [])
      handles.add(text(record(stage)?.handle));
    for (const task of handles) {
      if (!task || tasks.has(task)) continue;
      tasks.add(task);
      await attempt(`/v1/agent-tasks/${encodeURIComponent(task)}`);
    }
    for (const child of nested) await captureFlow(child, depth + 1);
  };
  for (const handle of flows) await captureFlow(handle, 0);

  // Questions asked by any run in this session tree (flows, relay runs, subagents, turns).
  await attempt(flowQuestionsPath(sessionId));

  // Capture run detail & logs for every task in the session tree:
  // - Remote relay jobs: pull their job log plus ended stdout/stderr full files.
  // - Non-remote tasks: capture paged task observation logs (and agent-task records for subagents).
  for (const task of treeTasks) {
    const handle = text(task.handle);
    if (!handle) continue;
    const ownerSessionId = text(record(task.owner)?.session_id) || sessionId;
    const kind = text(task.kind);

    if (kind === 'Subagent' && !tasks.has(handle)) {
      tasks.add(handle);
      await attempt(`/v1/agent-tasks/${encodeURIComponent(handle)}`);
    }

    const job = relayJobFromTask(task);
    const opId = job ? text(job.operation_id) : '';
    const siteId = job ? text(record(job.site)?.id) || null : null;
    const jobId =
      job && job.job_id !== null && job.job_id !== undefined && String(job.job_id).trim()
        ? String(job.job_id)
        : null;
    const logPath = job ? text(job.log) : '';

    if (opId) {
      const pullPath = `/v1/compute/jobs/${encodeURIComponent(opId)}/results/pull`;
      if (logPath) {
        const key = `${opId}::${logPath}`;
        if (!remoteLogs.has(key)) {
          remoteLogs.add(key);
          await attempt(pullPath, {
            site: siteId,
            path: logPath,
            job_id: jobId,
            handle,
          });
        }
      }
      const nestedJobs = Array.isArray(job?.jobs) ? job.jobs : [];
      for (const nested of nestedJobs) {
        const nestedJob = record(nested);
        const nestedLog = text(nestedJob?.log);
        if (!nestedLog) continue;
        const key = `${opId}::${nestedLog}`;
        if (remoteLogs.has(key)) continue;
        remoteLogs.add(key);
        const nestedJobId =
          nestedJob &&
          nestedJob.job_id !== null &&
          nestedJob.job_id !== undefined &&
          String(nestedJob.job_id).trim()
            ? String(nestedJob.job_id)
            : jobId;
        await attempt(pullPath, {
          site: siteId,
          path: nestedLog,
          job_id: nestedJobId,
          handle,
        });
      }
      const endOutput = record(record(job?.end)?.output);
      if (endOutput) {
        for (const streamValue of Object.values(endOutput)) {
          const streamPath = text(record(streamValue)?.path);
          if (!streamPath) continue;
          const key = `${opId}::${streamPath}`;
          if (remoteLogs.has(key)) continue;
          remoteLogs.add(key);
          await attempt(pullPath, {
            site: siteId,
            path: streamPath,
            job_id: jobId,
          });
        }
      }
      // RunLog reads remoteJobLog only when both operation_id and job.log are present;
      // otherwise it falls back to observeTasks, so only skip observeTasks when logPath exists.
      if (logPath) continue;
    }

    if (kind === 'Question' || kind === 'Session' || taskLogs.has(handle)) continue;
    taskLogs.add(handle);
    const observePath = `/v1/sessions/${encodeURIComponent(ownerSessionId)}/tasks/observe`;
    let obsCursor: string | undefined;
    const seenObsCursors = new Set<string>();
    for (let pageIndex = 0; pageIndex < MAX_OBSERVE_LOG_PAGES; pageIndex += 1) {
      const body: Record<string, unknown> = {
        tasks: [handle],
        view: 'progress',
        history: 'assignment',
        limit: 50,
      };
      if (obsCursor) body.cursor = obsCursor;
      const obs = record(await attempt(observePath, body));
      const firstTask = Array.isArray(obs?.tasks) ? record(obs.tasks[0]) : undefined;
      const truncated = firstTask?.output_truncated === true;
      obsCursor = truncated ? text(obs?.cursor) || undefined : undefined;
      if (!obsCursor || seenObsCursors.has(obsCursor)) break;
      seenObsCursors.add(obsCursor);
    }
  }
}
