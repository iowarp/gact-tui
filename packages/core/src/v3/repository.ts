import { z } from 'zod';
import type { ComposerMessagePart } from './composer-domain.js';
import { sessionMetadataPatch, type SessionUpdateInput } from './session-metadata-patch.js';
import { agentTaskRecordSchema } from './agent-task-domain.js';
import {
  activitySnapshotSchema,
  computeJobCancelResponseSchema,
  computeJobPullResponseSchema,
  computeJobsResponseSchema,
  computeSitesResponseSchema,
  type ActivitySnapshot,
  type ComputeJobCancelResponse,
  type ComputeJobPullResponse,
  type ComputeJobsResponse,
  type ComputeSitesResponse,
} from './activity-compute-domain.js';
import { stopScopeSchema, type StopChildren, type StopScope } from './stop-scope.js';
import type { AgentDelta } from './plugin-domain.js';
import type {
  Artifact,
  ArtifactDetail,
  ArtifactLineage,
  ArtifactRecord,
  CapabilityNegotiation,
  ApprovalRequest,
  PermissionLedgerItem,
  Session,
  SessionPage,
  SessionArtifactListing,
  SessionArtifactsScope,
  SessionDefaults,
  TranscriptPageOptions,
  TranscriptSnapshot,
  TurnAttempt,
  Workspace,
  ToolCatalogItem,
  UserQuestion,
} from './domain.js';
import {
  sessionSchema,
  turnAttemptSchema,
  workspaceSchema,
  sessionDefaultsSchema,
  userQuestionSchema,
} from './schemas.js';
import {
  artifactDetailSchema,
  artifactLineageSchema,
  sessionArtifactListingSchema,
  permissionListSchema,
  questionListSchema,
  sessionListSchema,
  sessionPageSchema,
  toolCatalogSchema,
  workspaceListSchema,
} from './repository-decoders.js';
import {
  readArtifactWithCustodyFallback,
  readBytesPath,
  readTextPath,
} from './artifact-custody.js';
import type { ClioTransport, StreamScope, TransportFrame } from './transport.js';
import {
  cursorPageQuery,
  readCursorPages,
  type CursorPage,
  type CursorPageOptions,
} from './transport.js';
import { prepareA2uiClientMetadata } from './a2ui/index.js';
import { PolicyTelemetryRepository } from './policy-telemetry-repository.js';
import { decodeCapabilities } from './capability-negotiation.js';
import { decodeTranscript } from './transcript-decoder.js';

/**
 * Artifact records requested per page while walking a session's registry.
 * Unit: records. Larger pages mean fewer round trips; the backend caps the
 */
const ARTIFACT_PAGE_SIZE = 200;
/**
 * Pages the walk follows before reporting a truncated listing. Unit: pages.
 * A runaway backstop against a backend that keeps handing back
 * cursors: at the page size above this is a ceiling of 20,000 records, far past
 * any real session. Reaching it is reported as `page_cap_reached`, never
 * silently swallowed.
 */
const MAX_ARTIFACT_PAGES = 100;

/**
 * Raised when the server fails to honor an explicitly requested artifact
 * listing scope (for example an older server ignoring `scope=active` and
 * returning unscoped durable history).
 */
export class SessionArtifactsScopeError extends Error {
  public readonly code = 'session_artifacts_scope_mismatch' as const;
  public readonly requestedScope: SessionArtifactsScope;
  public readonly receivedScope: string | undefined;

  public constructor(requestedScope: SessionArtifactsScope, receivedScope: string | undefined) {
    super(
      receivedScope
        ? `Session artifacts returned scope "${receivedScope}" for requested scope "${requestedScope}".`
        : `Session artifacts did not confirm requested scope "${requestedScope}".`,
    );
    this.name = 'SessionArtifactsScopeError';
    this.requestedScope = requestedScope;
    this.receivedScope = receivedScope;
  }
}

/** Verify a decoded session artifact listing matches the requested scope contract. */
export function assertSessionArtifactsScope<T extends { scope?: SessionArtifactsScope }>(
  result: T,
  requestedScope: SessionArtifactsScope | undefined,
): T {
  if (requestedScope === 'active') {
    if (result.scope !== 'active') {
      throw new SessionArtifactsScopeError('active', result.scope);
    }
    return result;
  }
  if (requestedScope === 'durable' && result.scope !== undefined && result.scope !== 'durable') {
    throw new SessionArtifactsScopeError('durable', result.scope);
  }
  return result;
}
export class ClioRepository extends PolicyTelemetryRepository {
  public constructor(transport: ClioTransport, clientMetadataScope = '') {
    super(transport, clientMetadataScope);
  }

  public capabilities(signal?: AbortSignal): Promise<CapabilityNegotiation> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/capabilities',
      decode: decodeCapabilities,
      signal,
    });
  }

  public async workspaces(signal?: AbortSignal): Promise<Workspace[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: '/v1/workspaces',
      decode: (value) => workspaceListSchema.parse(value),
      signal,
    });
    return result.workspaces;
  }

  public createWorkspace(
    input: { name: string; root_path: string; pinned?: boolean },
    signal?: AbortSignal,
  ): Promise<Workspace> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/workspaces',
      body: {
        name: input.name,
        root_path: input.root_path,
        metadata: input.pinned === undefined ? {} : { pinned: input.pinned },
      },
      decode: (value) => workspaceSchema.parse(value),
      signal,
    });
  }

  public updateWorkspace(
    workspaceId: string,
    input: { name?: string; pinned?: boolean; root_path?: string },
    signal?: AbortSignal,
  ): Promise<Workspace> {
    return this.transport.request({
      method: 'PATCH',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}`,
      body: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.pinned === undefined ? {} : { metadata: { pinned: input.pinned } }),
        ...(input.root_path === undefined ? {} : { root_path: input.root_path }),
      },
      decode: (value) => workspaceSchema.parse(value),
      signal,
    });
  }

  public grantWorkspaceFolder(
    workspaceId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/grants`,
      body: { kind: 'fs_root', pattern: path },
      decode: (value) => value,
      signal,
    });
  }

  public revokeWorkspaceFolder(
    workspaceId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const query = new URLSearchParams({ kind: 'fs_root', pattern: path });
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/grants?${query.toString()}`,
      decode: (value) => value,
      signal,
    });
  }

  public deleteWorkspace(workspaceId: string, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}`,
      decode: () => undefined,
      signal,
    });
  }

  /**
   * The conversation tree `sessionId` belongs to: its root, every descendant and
   * any ancestor between, from every workspace. Bounded by that one conversation.
   */
  public async sessionFamily(sessionId: string, signal?: AbortSignal): Promise<Session[]> {
    return this.sessionList(`family_of=${encodeURIComponent(sessionId)}`, signal);
  }

  /** The sessions waiting on a person (a permission or an answer) and their ancestors. */
  public async sessionsWaitingOnPerson(signal?: AbortSignal): Promise<Session[]> {
    return this.sessionList('waiting_on_person=true', signal);
  }

  /** The named sessions (unknown ids are left out). */
  public async sessionsById(ids: readonly string[], signal?: AbortSignal): Promise<Session[]> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return [];
    const CHUNK_SIZE = 50;
    if (unique.length <= CHUNK_SIZE) {
      return this.sessionList(`ids=${unique.map(encodeURIComponent).join(',')}`, signal);
    }
    const sessions: Session[] = [];
    for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
      const chunk = unique.slice(i, i + CHUNK_SIZE);
      sessions.push(
        ...(await this.sessionList(`ids=${chunk.map(encodeURIComponent).join(',')}`, signal)),
      );
    }
    return sessions;
  }

  private async sessionList(query: string, signal?: AbortSignal): Promise<Session[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/sessions?${query}`,
      decode: (value) => sessionListSchema.parse(value),
      signal,
    });
    return result.sessions;
  }

  public createSession(
    input: {
      workspace_id: string;
      title: string;
      provider_id?: string;
      model_id?: string;
      pinned?: boolean;
      /** The agent this session runs (`<marketplace>/<id>`); omitted uses the service default. */
      agent_ref?: string;
      /** Plugin changes the session's agent starts with. */
      agent_delta?: AgentDelta;
      mode?: 'plan' | 'edit' | 'architect';
      conversation_mode?: 'science' | 'coding';
      routing_mode?: 'auto' | 'chat' | 'experts' | 'reasoning_only';
      approval_mode?: 'ask' | 'auto-edits' | 'bypass' | 'ai-review' | 'spotter-ai';
      /** The fleet model (`<account>/<model>`) SPOTTER review runs on; omitted uses the conversation's. */
      spotter_model?: string;
    },
    signal?: AbortSignal,
  ): Promise<Session> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/sessions',
      body: {
        workspace_id: input.workspace_id,
        title: input.title,
        ...(input.provider_id || input.model_id
          ? { model: { provider_id: input.provider_id ?? '', model_id: input.model_id ?? '' } }
          : {}),
        ...(input.pinned === undefined &&
        !input.agent_ref &&
        !input.agent_delta &&
        !input.spotter_model
          ? {}
          : {
              metadata: {
                ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
                ...(input.agent_ref ? { agent_ref: input.agent_ref } : {}),
                ...(input.agent_delta ? { agent_delta: input.agent_delta } : {}),
                ...(input.spotter_model ? { spotter_model: input.spotter_model } : {}),
              },
            }),
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.conversation_mode ? { conversation_mode: input.conversation_mode } : {}),
        ...(input.routing_mode ? { routing_mode: input.routing_mode } : {}),
        ...(input.approval_mode ? { approval_mode: input.approval_mode } : {}),
      },
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  public updateSession(
    sessionId: string,
    input: SessionUpdateInput,
    signal?: AbortSignal,
  ): Promise<Session> {
    return this.transport.request({
      method: 'PATCH',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}`,
      body: {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...sessionMetadataPatch(input),
        ...(input.archived === undefined ? {} : { archived: input.archived }),
        ...(input.mode === undefined ? {} : { mode: input.mode }),
        ...(input.conversation_mode === undefined
          ? {}
          : { conversation_mode: input.conversation_mode }),
        ...(input.edit_mode === undefined ? {} : { edit_mode: input.edit_mode }),
        ...(input.routing_mode === undefined ? {} : { routing_mode: input.routing_mode }),
        ...(input.approval_mode === undefined ? {} : { approval_mode: input.approval_mode }),
        ...(input.provider_id || input.model_id
          ? { model: { provider_id: input.provider_id ?? '', model_id: input.model_id ?? '' } }
          : {}),
      },
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  public deleteSession(sessionId: string, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}`,
      decode: () => undefined,
      signal,
    });
  }

  public sessionDefaults(signal?: AbortSignal): Promise<SessionDefaults> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/session-defaults',
      decode: (value) => sessionDefaultsSchema.parse(value),
      signal,
    });
  }

  public updateSessionDefaults(
    input: Partial<Omit<SessionDefaults, 'effort'>> & { effort?: SessionDefaults['effort'] | null }, // null: model default
    signal?: AbortSignal,
  ): Promise<SessionDefaults> {
    return this.transport.request({
      method: 'PATCH',
      path: '/v1/session-defaults',
      body: input,
      decode: (value) => sessionDefaultsSchema.parse(value),
      signal,
    });
  }

  /**
   * One page of the conversation list, newest interaction first. `kinds` limits
   * it to those session kinds (the rail asks for conversations and branches),
   * `search` to titles containing it; without `workspaceId` every workspace is read.
   */
  public sessionPage(
    input: {
      workspaceId?: string;
      kinds?: readonly ('conversation' | 'branch' | 'agent' | 'lookup')[];
      limit: number;
      cursor?: string;
      search?: string;
      /** Only archived conversations; without it the server leaves them out. */
      archived?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<SessionPage> {
    const query = new URLSearchParams(
      input.workspaceId ? { workspace_id: input.workspaceId } : { include_all_workspaces: 'true' },
    );
    query.set('limit', String(input.limit));
    if (input.kinds?.length) query.set('kinds', input.kinds.join(','));
    if (input.cursor) query.set('cursor', input.cursor);
    if (input.search) query.set('q', input.search);
    if (input.archived) query.set('archived', 'true');
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions?${query.toString()}`,
      decode: (value) => sessionPageSchema.parse(value) as SessionPage,
      signal,
    });
  }

  public async tools(signal?: AbortSignal): Promise<ToolCatalogItem[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: '/v1/tools',
      decode: (value) => toolCatalogSchema.parse(value),
      signal,
    });
    return result.tools as ToolCatalogItem[];
  }

  public async catalogTools(signal?: AbortSignal): Promise<ToolCatalogItem[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: '/v1/catalog/tools',
      decode: (value) => toolCatalogSchema.parse(value),
      signal,
    });
    return result.tools as ToolCatalogItem[];
  }
  public async readArtifactText(
    artifactId: string,
    fetchPath?: string,
    signal?: AbortSignal,
  ): Promise<string> {
    return readArtifactWithCustodyFallback(
      artifactId,
      fetchPath,
      (path, requestSignal) => readTextPath(this.transport, path, requestSignal),
      signal,
    );
  }

  public readArtifactBytes(
    artifactId: string,
    fetchPath?: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    return readArtifactWithCustodyFallback(
      artifactId,
      fetchPath,
      (path, requestSignal) => readBytesPath(this.transport, path, requestSignal),
      signal,
    );
  }

  /** Reads a registered artifact's bytes through the server's own fetch path. */
  public readArtifactBytesFor(artifact: Artifact, signal?: AbortSignal): Promise<Uint8Array> {
    return this.readArtifactBytes(artifact.id, artifact.fetch_path, signal);
  }

  /** Reads a registered artifact's text through the server's own fetch path. */
  public readArtifactTextFor(artifact: Artifact, signal?: AbortSignal): Promise<string> {
    return this.readArtifactText(artifact.id, artifact.fetch_path, signal);
  }

  public artifactDetail(artifactId: string, signal?: AbortSignal): Promise<ArtifactDetail> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/artifacts/${encodeURIComponent(artifactId)}`,
      decode: (value) => artifactDetailSchema.parse(value),
      signal,
    });
  }

  /**
   * Reads the session artifact registry, including descendant outputs and used inputs.
   * Pass `{ scope: 'active' }` for current conversation views; omit or pass `'durable'`
   * for explicit all-history lineage.
   */
  public async sessionArtifacts(
    sessionId: string,
    signal?: AbortSignal,
    options: { scope?: SessionArtifactsScope } = {},
  ): Promise<SessionArtifactListing> {
    const requestedScope = options.scope;
    const produced = new Map<string, ArtifactRecord>();
    const used = new Map<string, ArtifactRecord>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    let childSessionIds: string[] = [];
    let includeChildren = false;
    let confirmedScope: SessionArtifactsScope | undefined;

    for (let pageIndex = 0; pageIndex < MAX_ARTIFACT_PAGES; pageIndex += 1) {
      const query = new URLSearchParams({
        include_children: 'true',
        include_used: 'true',
        limit: String(ARTIFACT_PAGE_SIZE),
      });
      if (requestedScope) query.set('scope', requestedScope);
      if (cursor) query.set('before', cursor);
      const page = await this.transport.request({
        method: 'GET',
        path: `/v1/sessions/${encodeURIComponent(sessionId)}/artifacts?${query.toString()}`,
        decode: (value) =>
          assertSessionArtifactsScope(sessionArtifactListingSchema.parse(value), requestedScope),
        signal,
      });
      if (page.scope) confirmedScope = page.scope;
      includeChildren ||= page.include_children;
      childSessionIds = page.child_session_ids;
      for (const record of page.artifacts) {
        produced.set(`${record.workspace_id}:${record.name}`, record);
      }
      for (const record of page.used) {
        used.set(`${record.workspace_id}:${record.name}`, record);
      }
      if (!page.next_cursor) {
        return {
          ...(confirmedScope ? { scope: confirmedScope } : {}),
          artifacts: [...produced.values()],
          used: [...used.values()],
          count: produced.size,
          include_children: includeChildren,
          child_session_ids: childSessionIds,
        };
      }
      if (seenCursors.has(page.next_cursor)) {
        return {
          ...(confirmedScope ? { scope: confirmedScope } : {}),
          artifacts: [...produced.values()],
          used: [...used.values()],
          count: produced.size,
          include_children: includeChildren,
          child_session_ids: childSessionIds,
          truncated: 'cursor_cycle_detected',
        };
      }
      seenCursors.add(page.next_cursor);
      cursor = page.next_cursor;
    }
    return {
      ...(confirmedScope ? { scope: confirmedScope } : {}),
      artifacts: [...produced.values()],
      used: [...used.values()],
      count: produced.size,
      include_children: includeChildren,
      child_session_ids: childSessionIds,
      truncated: 'page_cap_reached',
    };
  }

  public artifactLineage(
    artifactId: string,
    options: { direction?: 'upstream' | 'downstream' | 'both'; depth?: number } = {},
    signal?: AbortSignal,
  ): Promise<ArtifactLineage> {
    const query = new URLSearchParams({
      direction: options.direction ?? 'both',
      depth: String(options.depth ?? 5),
    });
    return this.transport.request({
      method: 'GET',
      path: `/v1/artifacts/${encodeURIComponent(artifactId)}/lineage?${query.toString()}`,
      decode: (value) => artifactLineageSchema.parse(value),
      signal,
    });
  }

  public exportArtifact(artifactId: string, signal?: AbortSignal): Promise<Uint8Array> {
    return readBytesPath(
      this.transport,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/export`,
      signal,
    );
  }

  public async permissions(
    signal?: AbortSignal,
    filters?: { sessionId?: string; status?: string },
  ): Promise<PermissionLedgerItem[]> {
    const query = new URLSearchParams();
    if (filters?.sessionId) query.set('session_id', filters.sessionId);
    if (filters?.status) query.set('status', filters.status);
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/permissions${query.size ? `?${query.toString()}` : ''}`,
      decode: (value) => permissionListSchema.parse(value),
      signal,
    });
    return result.permissions as PermissionLedgerItem[];
  }

  public async pendingApprovals(
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<ApprovalRequest[]> {
    const permissions = await this.permissions(signal, { sessionId, status: 'pending' });
    return permissions.map((permission) => ({
      id: permission.id,
      session_id: permission.session_id,
      tool_name: permission.tool_name,
      input: permission.input,
      summary: permission.summary,
      reason: permission.reason,
      risk: permission.risk,
      status: 'pending',
      created_at: permission.created_at,
    }));
  }

  public respondPermission(
    permissionId: string,
    action: 'allow' | 'deny' | 'allow_session' | 'allow_workspace' | 'allow_script',
    signal?: AbortSignal,
  ): Promise<void> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/permissions/${encodeURIComponent(permissionId)}`,
      body: { action },
      decode: () => undefined,
      signal,
    });
  }

  public async questions(
    sessionId: string,
    signal?: AbortSignal,
    status?: UserQuestion['status'],
  ): Promise<UserQuestion[]> {
    return readCursorPages((cursor) => this.questionsPage(sessionId, signal, status, { cursor }));
  }

  public async questionsPage(
    sessionId: string,
    signal?: AbortSignal,
    status?: UserQuestion['status'],
    page: CursorPageOptions = {},
  ): Promise<CursorPage<UserQuestion>> {
    const query = cursorPageQuery(page);
    if (status) query.set('status', status);
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/questions${query.size ? `?${query}` : ''}`,
      decode: (value) => questionListSchema.parse(value),
      signal,
    });
    return {
      items: result.questions,
      cursor: result.cursor,
      total: result.total,
      revision: result.revision,
    };
  }

  /**
   * Reads questions from the unscoped `/v1/questions` endpoint, optionally
   * filtered to one session. Mirrors `permissions`/`pendingApprovals`: the
   * endpoint itself accepts an optional `session_id`, so omitting it reads
   * every session's questions, including sessions this view has not
   * otherwise fetched — the same shape a descendant session's approval
   * already relies on.
   */
  public async allQuestions(
    signal?: AbortSignal,
    filters?: { sessionId?: string; status?: UserQuestion['status'] },
  ): Promise<UserQuestion[]> {
    return readCursorPages((cursor) => this.allQuestionsPage(signal, filters, { cursor }));
  }

  public async allQuestionsPage(
    signal?: AbortSignal,
    filters?: { sessionId?: string; status?: UserQuestion['status'] },
    page: CursorPageOptions = {},
  ): Promise<CursorPage<UserQuestion>> {
    const query = cursorPageQuery(page);
    if (filters?.sessionId) query.set('session_id', filters.sessionId);
    if (filters?.status) query.set('status', filters.status);
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/questions${query.size ? `?${query.toString()}` : ''}`,
      decode: (value) => questionListSchema.parse(value),
      signal,
    });
    return {
      items: result.questions,
      cursor: result.cursor,
      total: result.total,
      revision: result.revision,
    };
  }

  public async pendingQuestions(sessionId?: string, signal?: AbortSignal): Promise<UserQuestion[]> {
    return this.allQuestions(signal, { sessionId, status: 'pending' });
  }

  public answerQuestion(
    sessionId: string,
    questionId: string,
    answer: { answer?: string; selected_options?: string[]; parts?: ComposerMessagePart[] },
    signal?: AbortSignal,
  ): Promise<UserQuestion> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/answer`,
      body: answer,
      decode: (value) => userQuestionSchema.parse(value),
      signal,
    });
  }

  public cancelQuestion(
    sessionId: string,
    questionId: string,
    signal?: AbortSignal,
  ): Promise<UserQuestion> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/cancel`,
      decode: (value) => userQuestionSchema.parse(value),
      signal,
    });
  }

  /**
   * A conversation's transcript. Without `page` it is the whole conversation; with
   * `page.limit` it is the newest `limit` messages (older than `page.before`), and
   * `next_cursor` names the oldest of them when older messages remain.
   */
  public async transcript(
    sessionId: string,
    signal?: AbortSignal,
    page?: TranscriptPageOptions,
  ): Promise<TranscriptSnapshot> {
    const query = new URLSearchParams();
    if (page?.limit) query.set('limit', String(page.limit));
    if (page?.before) query.set('before', page.before);
    if (page?.scope) query.set('scope', page.scope);
    const value = await this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/messages${query.size ? `?${query}` : ''}`,
      decode: (value) => value,
      signal,
    });
    return decodeTranscript(value, signal);
  }

  public async retryTurn(
    sessionId: string,
    messageId: string,
    input: {
      execute?: boolean;
      notes?: string;
      provider_id?: string;
      model_id?: string;
    } = {},
    signal?: AbortSignal,
  ): Promise<TurnAttempt> {
    signal?.throwIfAborted();
    const prepared = await prepareA2uiClientMetadata(sessionId, undefined, {
      scope: this.clientMetadataScope,
      signal,
    });
    signal?.throwIfAborted();
    const result = await this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/retry`,
      body: prepared.metadata ? { ...input, metadata: prepared.metadata } : input,
      decode: (value) => turnAttemptSchema.parse(value),
      signal,
    });
    prepared.confirm();
    return result;
  }

  /**
   * Stop the conversation's reply. `children` says what happens to the work it started:
   * omitted or `keep` leaves it running, `stop` cancels it too.
   */
  public cancelSession(
    sessionId: string,
    signal?: AbortSignal,
    children?: StopChildren,
  ): Promise<void> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/cancel`,
      ...(children ? { body: { children } } : {}),
      decode: () => undefined,
      signal,
    });
  }

  /** The open work a Stop with `children: 'stop'` would reach. */
  public stopScope(sessionId: string, signal?: AbortSignal): Promise<StopScope> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/stop-scope`,
      decode: (value) => stopScopeSchema.parse(value),
      signal,
    });
  }

  /** Lift the quarantine a SPOTTER danger alert put on a session (the person's decision). */
  public liftSpotterQuarantine(sessionId: string, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/spotter/quarantine/lift`,
      decode: () => undefined,
      signal,
    });
  }

  public agentTask(
    taskId: string,
    signal?: AbortSignal,
  ): Promise<import('./agent-task-domain.js').AgentTaskRecord> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/agent-tasks/${encodeURIComponent(taskId)}`,
      decode: (value) => agentTaskRecordSchema.parse(value),
      signal,
    });
  }

  /** Continue an authorized immutable task-result cursor; never substitute the latest transcript. */
  public taskResultPage(
    sessionId: string,
    handle: string,
    cursor: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(handle)}/result?${new URLSearchParams({ cursor })}`,
      decode: (value) => z.record(z.unknown()).parse(value),
      signal,
    });
  }

  /** Cross-session active turns and open live views for the top-level Activity view. */
  public activitySnapshot(signal?: AbortSignal): Promise<ActivitySnapshot> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/activity',
      decode: (value) => activitySnapshotSchema.parse(value),
      signal,
    });
  }

  /** Instant configured compute sites read from disk without blocking on plugin server startup. */
  public computeSites(signal?: AbortSignal): Promise<ComputeSitesResponse> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/compute/sites',
      decode: (value) => computeSitesResponseSchema.parse(value),
      signal,
    });
  }

  /** Cluster jobs per site from task history and optionally live from the compute service. */
  public computeJobs(
    options: { site?: string; live?: boolean; timeoutS?: number } = {},
    signal?: AbortSignal,
  ): Promise<ComputeJobsResponse> {
    const params = new URLSearchParams();
    if (options.site) params.set('site', options.site);
    if (options.live) params.set('live', 'true');
    if (options.timeoutS !== undefined) params.set('timeout_s', String(options.timeoutS));
    const query = params.toString();
    return this.transport.request({
      method: 'GET',
      path: query ? `/v1/compute/jobs?${query}` : '/v1/compute/jobs',
      decode: (value) => computeJobsResponseSchema.parse(value),
      signal,
    });
  }

  /** Stop a running or queued cluster job. */
  public cancelComputeJob(
    operationId: string,
    body: { site?: string | null; job_id?: string | null; handle?: string | null } = {},
    signal?: AbortSignal,
  ): Promise<ComputeJobCancelResponse> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/compute/jobs/${encodeURIComponent(operationId)}/cancel`,
      body,
      decode: (value) => computeJobCancelResponseSchema.parse(value),
      signal,
    });
  }

  /** Pull or inspect a cluster job's result files. */
  public pullComputeJobResults(
    operationId: string,
    body: {
      site?: string | null;
      path?: string | null;
      job_id?: string | null;
      handle?: string | null;
      timeout_s?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<ComputeJobPullResponse> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/compute/jobs/${encodeURIComponent(operationId)}/results/pull`,
      body,
      decode: (value) => computeJobPullResponseSchema.parse(value),
      signal,
    });
  }

  public stream(
    scope: StreamScope,
    cursor?: string,
    signal?: AbortSignal,
  ): AsyncIterable<TransportFrame> {
    return this.transport.stream(scope, cursor, signal);
  }
}
