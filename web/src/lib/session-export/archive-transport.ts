import {
  TransportError,
  sessionReviewRequestKey,
  type ClioTransport,
  type TransportRequest,
  type SessionReviewSnapshot,
  type ArtifactTableQueryResult,
  type ArtifactTableQueryRequest,
} from '@clio/core/v3';
import { queryArchiveTable } from './archive-table-query';

/**
 * The transcripts an archive already carries, so a read of a session's
 * messages is answered from them instead of from a second captured copy:
 * `views` are the projected transcripts the conversation renders.
 */
export interface ArchiveTranscripts {
  views?: Readonly<
    Record<
      string,
      {
        messages: unknown[];
        tools?: unknown[];
        tasks?: unknown[];
        subagents?: unknown[];
        artifacts?: unknown[];
        surfaces?: unknown[];
      }
    >
  >;
}

const MESSAGES_PATH = /^\/v1\/sessions\/([^/?]+)\/messages(?:\?.*)?$/u;
const COMPUTE_PULL_PATH = /^\/v1\/compute\/jobs\/([^/?]+)\/results\/pull$/u;
const TASKS_OBSERVE_PATH = /^\/v1\/sessions\/([^/?]+)\/tasks\/observe$/u;
const GLOBAL_TASKS_QUERY_PATH = /^\/v1\/tasks\/query(?:\?(.*))?$/u;
const SESSION_TASKS_QUERY_PATH = /^\/v1\/sessions\/([^/?]+)\/tasks\/query(?:\?(.*))?$/u;
const SESSIONS_LIST_PATH = /^\/v1\/sessions(?:\?(.*))?$/u;
const WORKSPACE_FILES_PATH = /^\/v1\/workspaces\/([^/?]+)\/files(?:\?(.*))?$/u;
const WORKSPACE_FILE_READ_PATH = /^\/v1\/workspaces\/([^/?]+)\/files\/read(?:\?(.*))?$/u;
const SESSION_ARTIFACTS_PATH = /^\/v1\/sessions\/([^/?]+)\/artifacts(?:\?(.*))?$/u;

const ACTIVE_TASK_STATUSES = new Set([
  'queued',
  'running',
  'recovering',
  'stopping',
  'cancellation_requested',
  'pause_requested',
  'waiting_user',
  'waiting_permission',
]);

type CapturedTaskRow = Record<string, unknown> & {
  handle?: string;
  kind?: string;
  status?: string;
  created_at?: string;
  owner?: { session_id?: string };
};

/** The text of a page's inert data block (a dashboard export's file bytes, base64). */
export type ArchiveBlockReader = (id: string) => string | null | undefined;

const pageBlock: ArchiveBlockReader = (id) =>
  typeof document === 'undefined' ? undefined : document.getElementById(id)?.textContent;

function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Read captured responses and query captured tables; never contacts a live service. */
export class ArchiveTransport implements ClioTransport {
  /** Each embedded file is decoded once, on its first read. */
  private readonly embedded = new Map<string, Uint8Array>();
  /** Indexed captured task snapshots across all sessions in the archive. */
  private capturedTasksCache?: CapturedTaskRow[];

  public constructor(
    private readonly snapshot: SessionReviewSnapshot,
    private readonly transcripts: ArchiveTranscripts = {},
    private readonly block: ArchiveBlockReader = pageBlock,
  ) {}
  public async request<T>(request: TransportRequest<T>): Promise<T> {
    const match = request.path.match(/^\/v1\/artifacts\/([^/]+)\/table-query$/u);
    if (request.method === 'POST' && match && this.snapshot.tables[decodeURIComponent(match[1])]) {
      return request.decode(
        queryArchiveTable(
          this.snapshot.tables[decodeURIComponent(match[1])] as unknown as ArtifactTableQueryResult,
          request.body as ArtifactTableQueryRequest,
        ),
      );
    }
    const study = request.path.match(/^\/v1\/studies\/([^/]+)\/table-query$/u);
    const studyBody = request.body as (ArtifactTableQueryRequest & { source?: string }) | undefined;
    const studyTable = study
      ? this.snapshot.tables[`study://${decodeURIComponent(study[1]!)}/${studyBody?.source ?? ''}`]
      : undefined;
    // A study source answers as it stood at export: the archive holds no later entries.
    if (request.method === 'POST' && studyTable) {
      const { source: _source, ...query } = studyBody!;
      return request.decode(
        queryArchiveTable(studyTable as unknown as ArtifactTableQueryResult, query),
      );
    }
    // Replay captured read-only POST reads (relay job log pulls & task observations).
    if (
      request.method === 'POST' &&
      (COMPUTE_PULL_PATH.test(request.path) || TASKS_OBSERVE_PATH.test(request.path))
    ) {
      const response = this.lookupCapturedPost(request.path, request.body);
      if (response) return this.resolveResponse(request, response);
      throw new TransportError(
        'This log was not captured in the archive. See export coverage.',
        404,
        'archive_content_unavailable',
      );
    }
    if (request.method !== 'GET')
      throw new TransportError(
        'This is an offline review. Agent actions need a live session.',
        409,
        'archive_read_only',
      );
    const transcript = this.transcript(request);
    if (transcript !== undefined) return request.decode(transcript);
    let key = sessionReviewRequestKey(request.method, request.path);
    let response = this.snapshot.responses[key];
    // A read stored once for several paths (a study read by each of its branches).
    for (let hops = 0; response?.same_as && hops < 4; hops += 1) {
      key = response.same_as;
      response = this.snapshot.responses[key];
    }
    if (response && !response.same_as) return this.resolveResponse(request, response);

    const synthetic = this.syntheticGet(request);
    if (synthetic !== undefined) return request.decode(synthetic);

    throw new TransportError(
      'This content was not captured in the archive. See export coverage.',
      404,
      'archive_content_unavailable',
    );
  }

  private resolveResponse<T>(
    request: TransportRequest<T>,
    response: SessionReviewSnapshot['responses'][string],
  ): T {
    if (response.error)
      throw new TransportError(
        response.error.message,
        response.error.status,
        response.error.code,
        response.error.details,
      );
    let value =
      response.embedded !== undefined
        ? this.embeddedBytes(response.embedded)
        : response.bytes === undefined
          ? response.json
          : decodeBase64(response.bytes);
    if (request.responseType === 'text' && value instanceof Uint8Array)
      value = new TextDecoder().decode(value);
    return request.decode(value);
  }

  private lookupCapturedPost(
    path: string,
    body: unknown,
  ): SessionReviewSnapshot['responses'][string] | undefined {
    const exactKey = sessionReviewRequestKey('POST', path, body);
    const exact = this.snapshot.responses[exactKey];
    if (exact && !exact.same_as) return exact;
    // Match relay job log pulls by (operation path, remote file path) even if `handle` differs.
    if (COMPUTE_PULL_PATH.test(path)) {
      const requested = record(body);
      const requestedPath = typeof requested?.path === 'string' ? requested.path : '';
      const prefix = `POST ${path} `;
      for (const [key, entry] of Object.entries(this.snapshot.responses)) {
        if (!key.startsWith(prefix) || entry.same_as) continue;
        try {
          const capturedBody = record(JSON.parse(key.slice(prefix.length)));
          if (requestedPath && capturedBody?.path === requestedPath) return entry;
        } catch {
          // Ignore malformed keys.
        }
      }
    }
    return undefined;
  }

  private capturedTasks(): CapturedTaskRow[] {
    if (this.capturedTasksCache) return this.capturedTasksCache;
    const byHandle = new Map<string, CapturedTaskRow>();
    for (const [key, entry] of Object.entries(this.snapshot.responses)) {
      if (!key.startsWith('GET /v1/sessions/') || !key.includes('/tasks/query')) continue;
      const payload = record(entry.json);
      const rows = Array.isArray(payload?.tasks) ? payload.tasks : [];
      for (const row of rows) {
        const task = record(row) as CapturedTaskRow | undefined;
        if (task && typeof task.handle === 'string' && !byHandle.has(task.handle))
          byHandle.set(task.handle, task);
      }
    }
    this.capturedTasksCache = [...byHandle.values()];
    return this.capturedTasksCache;
  }

  private filterTasks(params: URLSearchParams, sessionId?: string): Record<string, unknown> {
    const handle = params.get('handle') ?? '';
    const kind = params.get('kind') ?? '';
    const activeOnly = params.get('active_only') === 'true';
    const order = params.get('order') ?? 'newest';
    const limit = Number(params.get('limit') ?? '200');
    let tasks = this.capturedTasks();
    if (handle) tasks = tasks.filter((task) => task.handle === handle);
    else if (sessionId && params.get('scope') !== 'tree')
      tasks = tasks.filter((task) => task.owner?.session_id === sessionId);
    if (kind) tasks = tasks.filter((task) => task.kind === kind);
    if (activeOnly)
      tasks = tasks.filter((task) => typeof task.status === 'string' && ACTIVE_TASK_STATUSES.has(task.status));
    tasks = [...tasks].sort((a, b) => {
      const aTime = typeof a.created_at === 'string' ? a.created_at : '';
      const bTime = typeof b.created_at === 'string' ? b.created_at : '';
      return order === 'oldest' ? aTime.localeCompare(bTime) : bTime.localeCompare(aTime);
    });
    if (Number.isFinite(limit) && limit > 0) tasks = tasks.slice(0, limit);
    return { tasks, total: tasks.length, cursor: null, revision: 1 };
  }

  private capturedSessions(): Record<string, unknown>[] {
    const sessions: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const [key, entry] of Object.entries(this.snapshot.responses)) {
      const match = key.match(/^GET \/v1\/sessions\/([^/?]+)$/u);
      if (!match) continue;
      const session = record(entry.json);
      const id = typeof session?.id === 'string' ? session.id : decodeURIComponent(match[1]!);
      if (session && !seen.has(id)) {
        seen.add(id);
        sessions.push(session);
      }
    }
    return sessions;
  }

  private syntheticGet(request: TransportRequest<unknown>): unknown {
    const globalTasks = request.path.match(GLOBAL_TASKS_QUERY_PATH);
    if (globalTasks) return this.filterTasks(new URLSearchParams(globalTasks[1] ?? ''));

    const sessionTasks = request.path.match(SESSION_TASKS_QUERY_PATH);
    if (sessionTasks) {
      return this.filterTasks(
        new URLSearchParams(sessionTasks[2] ?? ''),
        decodeURIComponent(sessionTasks[1]!),
      );
    }

    const sessionsList = request.path.match(SESSIONS_LIST_PATH);
    if (sessionsList) {
      const params = new URLSearchParams(sessionsList[1] ?? '');
      const idsParam = params.get('ids');
      const all = this.capturedSessions();
      if (idsParam) {
        const wanted = new Set(idsParam.split(',').filter(Boolean));
        return { sessions: all.filter((session) => wanted.has(String(session.id ?? ''))) };
      }
      return { sessions: all, total: all.length, next_cursor: null };
    }

    const wsFiles = request.path.match(WORKSPACE_FILES_PATH);
    if (wsFiles) {
      const wid = wsFiles[1]!;
      const fallbackKey = `GET /v1/workspaces/${wid}/files?include_hidden=true&exclude_service_storage=false`;
      const base = record(this.snapshot.responses[fallbackKey]?.json);
      if (base) {
        const params = new URLSearchParams(wsFiles[2] ?? '');
        const dir = params.get('directory');
        if (!dir) return base;
        const files = Array.isArray(base.files) ? base.files : [];
        const prefix = dir.endsWith('/') ? dir : `${dir}/`;
        return {
          ...base,
          files: files.filter((item) => {
            const path = record(item)?.path;
            return typeof path === 'string' && (path === dir || path.startsWith(prefix));
          }),
        };
      }
    }

    const wsFileRead = request.path.match(WORKSPACE_FILE_READ_PATH);
    if (wsFileRead) {
      const params = new URLSearchParams(wsFileRead[2] ?? '');
      const targetPath = params.get('path') ?? '';
      const toolOutputs = (this.snapshot as SessionReviewSnapshot & { tool_output_text?: Record<string, string> }).tool_output_text;
      if (targetPath && toolOutputs?.[targetPath] !== undefined) return toolOutputs[targetPath];
    }

    const artifacts = request.path.match(SESSION_ARTIFACTS_PATH);
    if (artifacts) {
      const sid = artifacts[1]!;
      const prefix = `GET /v1/sessions/${sid}/artifacts?`;
      for (const [key, entry] of Object.entries(this.snapshot.responses)) {
        if (key.startsWith(prefix) && entry.json) return entry.json;
      }
    }

    return undefined;
  }

  /** A file the page carries as an inert base64 block (a dashboard export, #1823). */
  private embeddedBytes(id: string): Uint8Array {
    const cached = this.embedded.get(id);
    if (cached) return cached;
    const text = this.block(id);
    if (!text)
      throw new TransportError(
        'This file was not included in the exported page.',
        404,
        'archive_content_unavailable',
      );
    const bytes = decodeBase64(text);
    this.embedded.set(id, bytes);
    return bytes;
  }

  /** A session's messages, answered from the transcript the archive carries. */
  private transcript(request: TransportRequest<unknown>): unknown {
    const match = request.path.match(MESSAGES_PATH);
    if (!match) return undefined;
    const sessionId = decodeURIComponent(match[1]!);
    const view = this.transcripts.views?.[sessionId];
    if (!view) return undefined;
    return {
      messages: view.messages,
      tools: view.tools ?? [],
      tasks: view.tasks ?? [],
      subagents: view.subagents ?? [],
      artifacts: view.artifacts ?? [],
      surfaces: view.surfaces ?? [],
    };
  }

  public stream(): AsyncIterable<never> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          throw new TransportError(
            'An offline archive has no live activity stream.',
            409,
            'archive_read_only',
          );
        },
      }),
    };
  }
}
