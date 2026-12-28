import {
  TransportError,
  sessionReviewRequestKey,
  toolInvocationSchema,
  type ClioTransport,
  type TransportRequest,
  type SessionReviewSnapshot,
  type ArtifactTableQueryResult,
  type ArtifactTableQueryRequest,
  type ToolInvocation,
} from '@clio/core/v3';
import { queryArchiveTable } from './archive-table-query';
import {
  decodeBase64BytesStreaming,
  isPieceJsonPointer,
  type ArchivePieceStore,
  type ArchiveRecordedResponse,
  type ArchiveSnapshot,
} from './archive-pieces';

export type { ArchiveRecordedResponse };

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

const MESSAGES_PATH = /^\/v1\/sessions\/([^/?]+)\/messages(?:\?(.*))?$/u;
const SESSION_A2UI_SURFACES_PATH = /^\/v1\/sessions\/([^/?]+)\/a2ui\/surfaces(?:\?(.*))?$/u;
const SESSION_TOOLS_PATH = /^\/v1\/sessions\/([^/?]+)\/tools\?(.+)$/u;
const SCIENCE_LOG_PATH = /^\/v1\/sessions\/([^/?]+)\/science-log$/u;
const SCIENCE_LOG_KEY = /^GET \/v1\/sessions\/([^/?]+)\/science-log$/u;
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

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function decodeSessionId(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

function scienceLogProvesSession(scienceLog: unknown, sessionId: string): boolean {
  const payload = record(scienceLog);
  if (!payload) return false;
  if (payload['session_id'] === sessionId) return true;
  if (payload['in_study'] !== true) return false;
  if (payload['root_session_id'] === sessionId) return true;
  const branches = payload['branches'];
  if (!Array.isArray(branches)) return false;
  return branches.some((branch) => record(branch)?.['session_id'] === sessionId);
}

function scienceLogMatchesRequest(
  scienceLog: unknown,
  requestedSessionId: string,
  hadAlias: boolean,
): boolean {
  if (scienceLogProvesSession(scienceLog, requestedSessionId)) return true;
  if (hadAlias) return false;
  const payload = record(scienceLog);
  if (!payload || payload['in_study'] === true) return false;
  const payloadSessionId = payload['session_id'];
  return payloadSessionId === undefined || payloadSessionId === null || payloadSessionId === '';
}

/** Read captured responses and query captured tables; never contacts a live service. */
export class ArchiveTransport implements ClioTransport {
  /** Each embedded file is decoded once, on its first read. */
  private readonly embedded = new Map<string, Uint8Array>();
  /** Decoded deferred table pieces, cached for repeated filter/sort queries. */
  private readonly decodedTables = new Map<string, ArtifactTableQueryResult>();
  /** Indexed captured task snapshots across all sessions in the archive. */
  private capturedTasksCache?: CapturedTaskRow[];
  private capturedTasksPromise?: Promise<CapturedTaskRow[]>;

  public constructor(
    private readonly snapshot: ArchiveSnapshot | SessionReviewSnapshot,
    private readonly transcripts: ArchiveTranscripts = {},
    private readonly block: ArchiveBlockReader = pageBlock,
    private readonly pieceStore?: ArchivePieceStore,
  ) {}

  private async resolveTable(key: string): Promise<ArtifactTableQueryResult | undefined> {
    const entry = this.snapshot.tables?.[key];
    if (!entry) return undefined;
    if (isPieceJsonPointer(entry)) {
      const cached = this.decodedTables.get(key);
      if (cached) return cached;
      if (!this.pieceStore) return undefined;
      const loaded = await this.pieceStore.loadJsonPiece<ArtifactTableQueryResult>(entry.piece_json);
      this.decodedTables.set(key, loaded);
      return loaded;
    }
    return entry as unknown as ArtifactTableQueryResult;
  }

  private async resolveEntryJson(
    entry: ArchiveRecordedResponse | undefined,
  ): Promise<unknown> {
    let current = entry;
    const visited = new Set<ArchiveRecordedResponse>();
    for (let hops = 0; current?.same_as && hops < 4; hops += 1) {
      if (visited.has(current)) return undefined;
      visited.add(current);
      current = this.snapshot.responses[current.same_as];
    }
    if (!current || current.error || current.same_as) return undefined;
    if (current.json !== undefined) return current.json;
    if (current.piece_json !== undefined && this.pieceStore) {
      return this.pieceStore.loadJsonPiece(current.piece_json);
    }
    return undefined;
  }

  public async request<T>(request: TransportRequest<T>): Promise<T> {
    const match = request.path.match(/^\/v1\/artifacts\/([^/]+)\/table-query$/u);
    if (request.method === 'POST' && match) {
      const table = await this.resolveTable(decodeURIComponent(match[1]!));
      if (table) {
        return request.decode(queryArchiveTable(table, request.body as ArtifactTableQueryRequest));
      }
    }
    const study = request.path.match(/^\/v1\/studies\/([^/]+)\/table-query$/u);
    const studyBody = request.body as (ArtifactTableQueryRequest & { source?: string }) | undefined;
    if (request.method === 'POST' && study) {
      const studyKey = `study://${decodeURIComponent(study[1]!)}/${studyBody?.source ?? ''}`;
      const studyTable = await this.resolveTable(studyKey);
      // A study source answers as it stood at export: the archive holds no later entries.
      if (studyTable) {
        const { source: _source, ...query } = studyBody!;
        return request.decode(queryArchiveTable(studyTable, query));
      }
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
    const toolBodies = await this.sessionTools(request);
    if (toolBodies !== undefined) return request.decode(toolBodies);
    const transcript = await this.transcript(request);
    if (transcript !== undefined) return request.decode(transcript);
    // Validate `scope=active` artifact reads through `syntheticGet` even if a
    // legacy archive stored an unscoped durable payload under a `?scope=active`
    // key; fail closed when neither an explicit `scope: 'active'` capture nor an
    // active view exists.
    const artifactsMatch = request.path.match(SESSION_ARTIFACTS_PATH);
    if (
      artifactsMatch &&
      new URLSearchParams(artifactsMatch[2] ?? '').get('scope') === 'active'
    ) {
      const synthetic = await this.syntheticGet(request);
      if (synthetic !== undefined) return request.decode(synthetic);
      throw new TransportError(
        'This content was not captured in the archive. See export coverage.',
        404,
        'archive_content_unavailable',
      );
    }
    // Validate `scope=active` surface reads through `syntheticGet` even if a legacy
    // archive stored an unscoped durable payload under the `?scope=active` key;
    // fail closed if neither an explicit `scope: 'active'` capture nor an active
    // view is available.
    const a2uiSurfacesMatch = request.path.match(SESSION_A2UI_SURFACES_PATH);
    if (
      a2uiSurfacesMatch &&
      new URLSearchParams(a2uiSurfacesMatch[2] ?? '').get('scope') === 'active'
    ) {
      const synthetic = await this.syntheticGet(request);
      if (synthetic !== undefined) return request.decode(synthetic);
      throw new TransportError(
        'This content was not captured in the archive. See export coverage.',
        404,
        'archive_content_unavailable',
      );
    }
    let key = sessionReviewRequestKey(request.method, request.path);
    let response: ArchiveRecordedResponse | undefined = this.snapshot.responses[key];
    const hadAlias = Boolean(response?.same_as);
    const visitedKeys = new Set<string>([key]);
    let aliasBroken = false;
    // A read stored once for several paths (a study read by each of its branches).
    for (let hops = 0; response?.same_as && hops < 4; hops += 1) {
      const nextKey = response.same_as;
      if (visitedKeys.has(nextKey)) {
        aliasBroken = true;
        response = undefined;
        break;
      }
      visitedKeys.add(nextKey);
      key = nextKey;
      response = this.snapshot.responses[key];
    }
    if (response?.same_as) {
      aliasBroken = true;
      response = undefined;
    }
    if (response && !response.same_as) {
      if (hadAlias && SCIENCE_LOG_PATH.test(request.path) && !SCIENCE_LOG_KEY.test(key)) {
        throw new TransportError(
          'This content was not captured in the archive. See export coverage.',
          404,
          'archive_content_unavailable',
        );
      }
      return this.resolveResponse(request, response, hadAlias);
    }

    const scienceLog = await this.rootScienceLogFallback(request.path, {
      hadAlias,
      aliasBroken,
      resolvedKey: key,
    });
    if (scienceLog !== undefined) return request.decode(scienceLog);

    const synthetic = await this.syntheticGet(request);
    if (synthetic !== undefined) return request.decode(synthetic);

    throw new TransportError(
      'This content was not captured in the archive. See export coverage.',
      404,
      'archive_content_unavailable',
    );
  }

  /**
   * `index.science_log_piece` stores only the archive root session's science log.
   * Use it only when the request targets that root session directly or follows an
   * intact `same_as` link to the root session's science-log key, and the loaded
   * payload itself proves identity for the requested session.
   */
  private async rootScienceLogFallback(
    path: string,
    alias: { hadAlias: boolean; aliasBroken: boolean; resolvedKey: string },
  ): Promise<unknown> {
    if (alias.aliasBroken || !this.pieceStore?.index.science_log_piece) return undefined;
    const pathMatch = path.match(SCIENCE_LOG_PATH);
    if (!pathMatch) return undefined;
    const requestedSessionId = decodeSessionId(pathMatch[1]!);
    const rootSessionId = this.pieceStore.sessions[0]?.session.id;
    if (!requestedSessionId || !rootSessionId) return undefined;

    if (alias.hadAlias) {
      const targetMatch = alias.resolvedKey.match(SCIENCE_LOG_KEY);
      const targetSessionId = targetMatch ? decodeSessionId(targetMatch[1]!) : undefined;
      if (targetSessionId !== rootSessionId) return undefined;
    } else if (requestedSessionId !== rootSessionId) {
      return undefined;
    }

    const scienceLog = await this.pieceStore.loadScienceLog();
    if (scienceLog === undefined) return undefined;
    if (!scienceLogProvesSession(scienceLog, rootSessionId)) return undefined;
    if (
      requestedSessionId !== rootSessionId &&
      !scienceLogProvesSession(scienceLog, requestedSessionId)
    ) {
      return undefined;
    }
    return scienceLog;
  }

  private async resolveResponse<T>(
    request: TransportRequest<T>,
    response: ArchiveRecordedResponse,
    hadAlias = false,
  ): Promise<T> {
    if (response.error)
      throw new TransportError(
        response.error.message,
        response.error.status,
        response.error.code,
        response.error.details,
      );
    let value: unknown;
    if (response.piece_json !== undefined) {
      if (!this.pieceStore)
        throw new TransportError(
          'This content piece could not be loaded without an archive piece store.',
          404,
          'archive_content_unavailable',
        );
      value = await this.pieceStore.loadJsonPiece(response.piece_json);
    } else if (response.piece_bytes !== undefined) {
      if (!this.pieceStore)
        throw new TransportError(
          'This binary piece could not be loaded without an archive piece store.',
          404,
          'archive_content_unavailable',
        );
      value = await this.pieceStore.loadBytesPiece(response.piece_bytes);
    } else if (response.embedded !== undefined) {
      value = await this.embeddedBytes(response.embedded);
    } else if (response.bytes !== undefined) {
      value = await decodeBase64BytesStreaming(response.bytes);
    } else {
      value = response.json;
    }
    if (request.responseType === 'text' && value instanceof Uint8Array)
      value = new TextDecoder().decode(value);
    const scienceLogMatch = request.path.match(SCIENCE_LOG_PATH);
    if (scienceLogMatch) {
      const requestedSessionId = decodeSessionId(scienceLogMatch[1]!);
      if (!requestedSessionId || !scienceLogMatchesRequest(value, requestedSessionId, hadAlias)) {
        throw new TransportError(
          'This content was not captured in the archive. See export coverage.',
          404,
          'archive_content_unavailable',
        );
      }
    }
    return request.decode(value);
  }

  private lookupCapturedPost(
    path: string,
    body: unknown,
  ): ArchiveRecordedResponse | undefined {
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

  private async capturedTasks(): Promise<CapturedTaskRow[]> {
    if (this.capturedTasksCache) return this.capturedTasksCache;
    if (this.capturedTasksPromise) return this.capturedTasksPromise;
    this.capturedTasksPromise = (async () => {
      const byHandle = new Map<string, CapturedTaskRow>();
      const entries = Object.entries(this.snapshot.responses).filter(
        ([key]) =>
          key.startsWith('GET /v1/tasks/query') ||
          (key.startsWith('GET /v1/sessions/') && key.includes('/tasks/query')),
      );
      for (const [, entry] of entries) {
        const json = await this.resolveEntryJson(entry);
        const payload = record(json);
        const rows = Array.isArray(payload?.tasks) ? payload.tasks : [];
        for (const row of rows) {
          const task = record(row) as CapturedTaskRow | undefined;
          if (task && typeof task.handle === 'string' && !byHandle.has(task.handle))
            byHandle.set(task.handle, task);
        }
      }
      this.capturedTasksCache = [...byHandle.values()];
      return this.capturedTasksCache;
    })();
    return this.capturedTasksPromise;
  }

  private async filterTasks(
    params: URLSearchParams,
    sessionId?: string,
  ): Promise<Record<string, unknown>> {
    const handle = params.get('handle') ?? '';
    const kind = params.get('kind') ?? '';
    const activeOnly = params.get('active_only') === 'true';
    const order = params.get('order') ?? 'newest';
    const limit = Number(params.get('limit') ?? '200');
    let tasks = await this.capturedTasks();
    if (handle) tasks = tasks.filter((task) => task.handle === handle);
    else if (sessionId && params.get('scope') !== 'tree')
      tasks = tasks.filter((task) => task.owner?.session_id === sessionId);
    if (kind) tasks = tasks.filter((task) => task.kind === kind);
    if (activeOnly)
      tasks = tasks.filter(
        (task) => typeof task.status === 'string' && ACTIVE_TASK_STATUSES.has(task.status),
      );
    tasks = [...tasks].sort((a, b) => {
      const aTime = typeof a.created_at === 'string' ? a.created_at : '';
      const bTime = typeof b.created_at === 'string' ? b.created_at : '';
      return order === 'oldest' ? aTime.localeCompare(bTime) : bTime.localeCompare(aTime);
    });
    if (Number.isFinite(limit) && limit > 0) tasks = tasks.slice(0, limit);
    return { tasks, total: tasks.length, cursor: null, revision: 1 };
  }

  private async capturedSessions(): Promise<Record<string, unknown>[]> {
    const sessions: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const [key, entry] of Object.entries(this.snapshot.responses)) {
      const match = key.match(/^GET \/v1\/sessions\/([^/?]+)$/u);
      if (!match) continue;
      const json = await this.resolveEntryJson(entry);
      const session = record(json);
      const id = typeof session?.id === 'string' ? session.id : decodeURIComponent(match[1]!);
      if (session && !seen.has(id)) {
        seen.add(id);
        sessions.push(session);
      }
    }
    if (this.pieceStore) {
      for (const entry of this.pieceStore.sessions) {
        const sid = entry.session.id;
        if (seen.has(sid)) continue;
        seen.add(sid);
        sessions.push({
          id: sid,
          title: entry.session.title,
          workspace_id:
            entry.session.workspace_id ??
            (typeof entry.workspace?.id === 'string' ? entry.workspace.id : ''),
          created_at: entry.session.created_at ?? this.pieceStore.index.exported_at ?? '',
          updated_at: entry.session.created_at ?? this.pieceStore.index.exported_at ?? '',
          status: 'completed',
        });
      }
    }
    return sessions;
  }

  private async syntheticGet(request: TransportRequest<unknown>): Promise<unknown> {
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
      const all = await this.capturedSessions();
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
      const base = record(await this.resolveEntryJson(this.snapshot.responses[fallbackKey]));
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
      const toolOutputs = (
        this.snapshot as ArchiveSnapshot & { tool_output_text?: Record<string, string> }
      ).tool_output_text;
      if (targetPath && toolOutputs?.[targetPath] !== undefined) return toolOutputs[targetPath];
      if (targetPath && this.pieceStore?.hasSpilledOutput(targetPath)) {
        const spilled = await this.pieceStore.loadSpilledOutput(targetPath);
        if (spilled !== undefined) return spilled;
      }
    }

    const artifacts = request.path.match(SESSION_ARTIFACTS_PATH);
    if (artifacts) {
      const rawSid = artifacts[1]!;
      const sid = decodeSessionId(rawSid);
      const params = new URLSearchParams(artifacts[2] ?? '');
      const requestedScope = params.get('scope');
      const activeScope = requestedScope === 'active';
      const requestedBefore = params.get('before') ?? '';
      const prefix = `GET /v1/sessions/${rawSid}/artifacts?`;
      const exactKey = sessionReviewRequestKey('GET', request.path);

      const matchesBefore = (key: string): boolean => {
        const query = key.slice(prefix.length);
        return (new URLSearchParams(query).get('before') ?? '') === requestedBefore;
      };

      const candidateKeys = [
        ...(this.snapshot.responses[exactKey] ? [exactKey] : []),
        ...Object.keys(this.snapshot.responses).filter(
          (key) => key !== exactKey && key.startsWith(prefix) && matchesBefore(key),
        ),
      ];

      let capturedFallback: Record<string, unknown> | undefined;
      for (const key of candidateKeys) {
        const resolved = record(await this.resolveEntryJson(this.snapshot.responses[key]));
        if (!resolved) continue;
        if (activeScope) {
          if (resolved.scope === 'active') return resolved;
          continue;
        }
        if (requestedScope === 'durable') {
          if (resolved.scope === undefined || resolved.scope === 'durable') return resolved;
          continue;
        }
        if (resolved.scope === undefined || resolved.scope === 'durable') {
          return resolved;
        }
        capturedFallback ??= resolved;
      }

      if (activeScope) {
        if (!requestedBefore && sid) {
          // Existing offline exports created before `/artifacts?scope=active` lack a
          // scoped registry capture, but still carry an active-branch `export-review`
          // view. Never return unscoped durable registry records as `scope=active`;
          // return an empty scoped listing so `ArchiveWorkbench` keeps active
          // `view.artifacts` without leaking discarded history or breaking legacy files.
          const view =
            this.transcripts.views?.[sid] ??
            (this.pieceStore?.sessionEntry(sid)
              ? await this.pieceStore.loadSessionView(sid)
              : undefined);
          if (view) {
            return {
              scope: 'active',
              artifacts: [],
              used: [],
              count: 0,
              include_children: false,
              child_session_ids: [],
            };
          }
        }
        return undefined;
      }

      if (capturedFallback) return capturedFallback;
    }

    const a2uiSurfaces = request.path.match(SESSION_A2UI_SURFACES_PATH);
    if (a2uiSurfaces) {
      const rawSid = a2uiSurfaces[1]!;
      const sid = decodeSessionId(rawSid);
      const params = new URLSearchParams(a2uiSurfaces[2] ?? '');
      const activeScope = params.get('scope') === 'active';
      const fallbackKeys = activeScope
        ? [
            `GET /v1/sessions/${rawSid}/a2ui/surfaces?scope=active`,
            `GET /v1/sessions/${rawSid}/a2ui/surfaces`,
          ]
        : [
            `GET /v1/sessions/${rawSid}/a2ui/surfaces`,
            `GET /v1/sessions/${rawSid}/a2ui/surfaces?scope=active`,
          ];
      let capturedUnscoped: Record<string, unknown> | undefined;
      for (const key of fallbackKeys) {
        const resolved = record(await this.resolveEntryJson(this.snapshot.responses[key]));
        if (!resolved) continue;
        if (!activeScope || resolved.scope === 'active') return resolved;
        capturedUnscoped ??= resolved;
      }
      if (sid) {
        // Older archives may have captured an unscoped durable `/a2ui/surfaces`
        // response; prefer the archive's `export-review` view surfaces (already
        // active-projected by the server) when answering `?scope=active`.
        const view =
          this.transcripts.views?.[sid] ??
          (this.pieceStore?.sessionEntry(sid)
            ? await this.pieceStore.loadSessionView(sid)
            : undefined);
        if (view?.surfaces) {
          return {
            ...(activeScope ? { scope: 'active' } : {}),
            surfaces: view.surfaces,
            degradations: [],
          };
        }
        // Fail closed on `?scope=active` when neither a scoped active capture nor an
        // active-branch view exists — never leak raw durable rows into active reads.
        if (activeScope) return undefined;
        if (capturedUnscoped) return capturedUnscoped;
        const sessionSurfaces = this.snapshot.sessions?.[sid];
        if (Array.isArray(sessionSurfaces)) {
          return { surfaces: sessionSurfaces, degradations: [] };
        }
      } else if (!activeScope && capturedUnscoped) {
        return capturedUnscoped;
      }
    }

    return undefined;
  }

  /** A file the page carries as an inert base64 block (a dashboard export, #1823). */
  private async embeddedBytes(id: string): Promise<Uint8Array> {
    const cached = this.embedded.get(id);
    if (cached) return cached;
    const text = this.block(id);
    if (!text)
      throw new TransportError(
        'This file was not included in the exported page.',
        404,
        'archive_content_unavailable',
      );
    const bytes = await decodeBase64BytesStreaming(text);
    this.embedded.set(id, bytes);
    return bytes;
  }

  /** Hydrate slim tool references on demand from compressed tool-body buckets. */
  private async sessionTools(request: TransportRequest<unknown>): Promise<unknown> {
    const match = request.path.match(SESSION_TOOLS_PATH);
    if (!match) return undefined;
    const sessionId = decodeURIComponent(match[1]!);
    const params = new URLSearchParams(match[2]!);
    const rawIds = params.get('ids') ?? '';
    const ids = rawIds
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (this.pieceStore) {
      return this.pieceStore.loadToolBodies(sessionId, ids);
    }
    const view = this.transcripts.views?.[sessionId];
    if (!view) return undefined;
    const byId = new Map<string, ToolInvocation>();
    for (const rawTool of view.tools ?? []) {
      const parsed = toolInvocationSchema.safeParse(rawTool);
      if (parsed.success) byId.set(parsed.data.id, parsed.data);
    }
    const tools: ToolInvocation[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const hit = byId.get(id);
      if (hit) tools.push(hit);
      else missing.push(id);
    }
    return { tools, missing };
  }

  /** A session's messages, answered from the transcript the archive carries. */
  private async transcript(request: TransportRequest<unknown>): Promise<unknown> {
    const match = request.path.match(MESSAGES_PATH);
    if (!match) return undefined;
    const sessionId = decodeURIComponent(match[1]!);
    const params = new URLSearchParams(match[2] ?? '');
    const activeScope = params.get('scope') === 'active';
    const view =
      this.transcripts.views?.[sessionId] ??
      (this.pieceStore?.sessionEntry(sessionId)
        ? await this.pieceStore.loadSessionView(sessionId)
        : undefined);
    if (!view) return undefined;
    return {
      ...(activeScope ? { scope: 'active' } : {}),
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
