import { z } from 'zod';
import type { Session } from './domain.js';
import { sessionSchema } from './schemas.js';
import { NO_TIME_LIMIT, type ClioTransport } from './transport.js';
import {
  captureSessionReview,
  type SessionDocumentOmissionsSummary,
  type SessionExportMode,
  type SessionExportOptions,
  type SessionReviewSnapshot,
  type ViewKeeper,
} from './session-export-snapshot.js';

const sessionDocumentOmissionsSummarySchema = z.object({
  mode: z.enum(['transcript', 'effects', 'full']).optional(),
  documents: z
    .array(
      z.object({
        document: z.string(),
        passages: z.number().int().nonnegative(),
        images: z.number().int().nonnegative(),
      }),
    )
    .default([]),
  total_passages: z.number().int().nonnegative().default(0),
  total_images: z.number().int().nonnegative().default(0),
});

const rollbackResultSchema = z.object({
  session_id: z.string(),
  operation: z.enum(['undo', 'rewind']),
  deleted_message_ids: z.array(z.string()).default([]),
  message_count: z.number().int().nonnegative(),
});

export interface CheckpointRewind {
  messageId: string;
  mode: 'paired' | 'files' | 'summary' | 'recover';
}

const compactResultSchema = z.object({
  session_id: z.string(),
  compacted: z.boolean(),
  reason: z.string().optional(),
  summary_message_id: z.string().optional(),
});
const shareResultSchema = z.object({
  token: z.string(),
  session_id: z.string(),
  url: z.string(),
  expires_at: z.union([z.string(), z.number()]),
});

/** Session branching, portability, and destructive history workflows. */
export class SessionHistoryRepository {
  public constructor(
    protected readonly transport: ClioTransport,
    protected readonly clientMetadataScope = '',
  ) {}

  /** Read the authoritative session, including its parent and current behavior. */
  public session(sessionId: string, workspaceId: string, signal?: AbortSignal): Promise<Session> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  /** The session record as the service reports it, without a workspace scope. */
  public sessionRecord(sessionId: string, signal?: AbortSignal): Promise<Session> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}`,
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  public exportSession(sessionId: string, signal?: AbortSignal): Promise<unknown> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/export`,
      decode: (value) => value,
      signal,
    });
  }

  /** Preview per-document counts of omitted passages and images before downloading. */
  public previewSessionDocumentOmissions(
    sessionId: string,
    mode: SessionExportMode = 'transcript',
    signal?: AbortSignal,
  ): Promise<SessionDocumentOmissionsSummary> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/export-document-omissions?mode=${encodeURIComponent(mode)}`,
      decode: (value) => sessionDocumentOmissionsSummarySchema.parse(value),
      signal,
    });
  }

  /** Save an offline visual review with optional effect/workspace payloads. */
  public async prepareSessionArchive(
    sessionId: string,
    mode: SessionExportMode,
    renderer: { javascript: string; stylesheet: string },
    options?: SessionExportOptions,
    views?: ViewKeeper,
  ): Promise<{
    download_path: string;
    filename: string;
    document_omissions?: SessionDocumentOmissionsSummary;
  }> {
    const raw = (await this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/export-review`,
      decode: (value) => value,
    })) as {
      children?: { session: { id: string } }[];
    };
    const sessionIds = [sessionId, ...(raw.children ?? []).map((row) => row.session.id)];
    const snapshot = await captureSessionReview(this.transport, sessionIds, raw, undefined, {
      mode,
    });
    try {
      await views?.keep(snapshot, sessionIds);
      return await this.packSessionArchive(sessionId, mode, { ...renderer, snapshot }, options);
    } finally {
      views?.close();
    }
  }

  private packSessionArchive(
    sessionId: string,
    mode: SessionExportMode,
    review: { javascript: string; stylesheet: string; snapshot: SessionReviewSnapshot },
    options?: SessionExportOptions,
  ): Promise<{
    download_path: string;
    filename: string;
    document_omissions?: SessionDocumentOmissionsSummary;
  }> {
    const omitContent = Boolean(options?.omitDocumentContent || options?.omitDocumentRenders);
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/export-download`,
      body: {
        mode,
        ...(omitContent ? { omit_document_content: true, omit_document_renders: true } : {}),
        visual_review: review,
      },
      timeoutMs: 30 * 60 * 1000,
      decode: (value) => {
        return z
          .object({
            download_path: z.string().regex(/^\/v1\/session-export-downloads\/[a-f0-9]{64}$/u),
            filename: z.string(),
            document_omissions: sessionDocumentOmissionsSummarySchema.optional(),
          })
          .parse(value);
      },
    });
  }

  public importSession(value: unknown, signal?: AbortSignal): Promise<Session> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/sessions/import',
      body: value,
      decode: (response) => sessionSchema.parse(response),
      signal,
    });
  }

  public forkSession(
    sessionId: string,
    input: { at_message_id?: string; title?: string } = {},
    signal?: AbortSignal,
  ): Promise<Session> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/fork`,
      body: input,
      timeoutMs: NO_TIME_LIMIT,
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  /**
   * Move a conversation or branch to another workspace (clio-agent
   * `POST /v1/sessions/{sid}/move`, capability `x_clio_session_move`). Its side
   * and agent sessions move with it; workspace files stay where they are. The
   * returned session records `metadata.last_workspace_move`.
   */
  public moveSession(
    sessionId: string,
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<Session> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/move`,
      body: { workspace_id: workspaceId },
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  /**
   * Open a read-only side conversation on `sessionId`, carrying its context
   * (clio-agent `POST /v1/sessions/{sid}/side-sessions`). The aside can only
   * run tools that declare no side effects and never writes to the parent; it
   * replaces any earlier aside of the same parent and is closed with
   * `deleteSession`.
   */
  public openSideSession(
    sessionId: string,
    selection: { text: string; message_id: string },
    signal?: AbortSignal,
  ): Promise<Session> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/side-sessions`,
      body: { selection },
      decode: (value) => sessionSchema.parse(value),
      signal,
    });
  }

  public undoSession(sessionId: string, count = 1, signal?: AbortSignal) {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/undo`,
      body: { count },
      timeoutMs: NO_TIME_LIMIT,
      decode: (value) => rollbackResultSchema.parse(value),
      signal,
    });
  }

  public rewindSession(
    sessionId: string,
    messageId: string,
    includeTarget = false,
    signal?: AbortSignal,
  ) {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/rewind`,
      body: { message_id: messageId, include_target: includeTarget },
      timeoutMs: NO_TIME_LIMIT,
      decode: (value) => rollbackResultSchema.parse(value),
      signal,
    });
  }

  /** The peer keeps the checkpoint message. Files and recovery do not delete messages. */
  public restoreCheckpoint(sessionId: string, { messageId, mode }: CheckpointRewind) {
    const result = z.object({
      session_id: z.literal(sessionId),
      mode: z.literal(mode),
      archive_id: z.string().min(1),
    });
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/rewind`,
      body: { message_id: messageId, include_target: false, mode },
      timeoutMs: NO_TIME_LIMIT,
      decode: (value) => {
        const restored = result.parse(value);
        const deleted_message_ids =
          mode === 'files' || mode === 'recover'
            ? []
            : rollbackResultSchema.parse(value).deleted_message_ids;
        return { ...restored, deleted_message_ids };
      },
    });
  }

  /**
   * Compacts a session's context. `scope` names one agent's working context
   * (the context panel's selected agent); without it the service compacts the
   * session's main conversation. Progress and the resulting summary arrive on
   * the live stream as `compaction.*` events and a `summarization` injection.
   */
  public compactSession(sessionId: string, scope?: string, signal?: AbortSignal) {
    const query = scope ? `?scope=${encodeURIComponent(scope)}` : '';
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/compact${query}`,
      body: {},
      timeoutMs: NO_TIME_LIMIT,
      decode: (value) => compactResultSchema.passthrough().parse(value),
      signal,
    });
  }

  public shareSession(sessionId: string, ttlSeconds: number, signal?: AbortSignal) {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/share`,
      body: { ttl_s: ttlSeconds },
      decode: (value) => shareResultSchema.parse(value),
      signal,
    });
  }
}
