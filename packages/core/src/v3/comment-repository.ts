import { z } from 'zod';
import { readBytesPath } from './artifact-custody.js';
import type {
  CommentAttachment,
  CommentMarkInput,
  CommentTarget,
  CommentThreadList,
  SentCommentSession,
} from './comment-domain.js';
import type { ArtifactReview } from './document-domain.js';
import {
  artifactReviewSchema,
  documentAnchorSchema,
  DocumentRepository,
} from './document-repository.js';

const commentTargetSchema = z.object({
  artifact_id: z.string(),
  name: z.string(),
  workspace_id: z.string(),
  version: z.number().int().positive(),
  sha256: z.string(),
  path: z.string().default(''),
  producer: z.record(z.string(), z.unknown()).default({}),
});
const threadListSchema = z.object({
  artifact_id: z.string(),
  head: commentTargetSchema,
  next_label: z.string(),
  threads: z.array(artifactReviewSchema),
});
const sentSessionSchema = z.object({
  session_key: z.string(),
  message_id: z.string().default(''),
  threads: z.array(artifactReviewSchema),
});

const commentAttachmentSchema = z.object({
  kind: z.enum([
    'agent-answer',
    'a2ui-surface',
    'browser-page',
    'mcp-app',
    'file-view',
    'file-passage',
  ]),
  title: z.string().optional(),
  marks: z.array(
    z.object({
      label: z.string(),
      anchor: documentAnchorSchema,
      comment: z.string().default(''),
    }),
  ),
  images: z.unknown(),
});
/** A message as the service stores it: what it was sent with, before it is shown. */
const sentPartsSchema = z.object({
  parts: z.array(
    z.object({
      type: z.string(),
      data: z.string().nullish(),
      metadata: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
});

/** Comment sessions, drafts, threads and workspace-file comment targets (comments plan). */
export class CommentRepository extends DocumentRepository {
  /** The artifact version a workspace file is, or `undefined` when it is not one yet. */
  public async commentTarget(
    workspaceId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<CommentTarget | null> {
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/comment-targets?path=${encodeURIComponent(path)}`,
      decode: (value) => z.object({ artifact: commentTargetSchema.nullable() }).parse(value),
      signal,
    });
    // null, not undefined, for a file with no artifact yet: query caches refuse undefined.
    return result.artifact;
  }

  /** The comment sessions a sent message carried, with the pictures the service kept of them. */
  public sentComments(
    sessionId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<CommentAttachment[]> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
      decode: (value) => {
        const { parts } = sentPartsSchema.parse(value);
        return parts.flatMap((part, at): CommentAttachment[] => {
          const session = part.type === 'comment_session' && part.metadata.comment_session;
          if (!session || typeof session !== 'object') return [];
          const { images: _images, ...comment } = commentAttachmentSchema.parse(session);
          // The service takes a page's picture itself, each time the comment is sent.
          // Its pictures stand after it, before the next session's.
          const next = parts.findIndex(
            ({ type }, index) => index > at && type === 'comment_session',
          );
          const images =
            comment.kind === 'browser-page'
              ? []
              : parts
                  .slice(at + 1, next < 0 ? undefined : next)
                  .filter(
                    ({ data, metadata, type }) =>
                      type === 'image' && data && 'comment_session' in metadata,
                  )
                  .map(({ data, metadata }) => {
                    const label = /^(S\d+) at /u.exec(String(metadata.caption ?? ''))?.[1];
                    return { ...(label ? { label } : {}), data: data! };
                  });
          return [images.length ? { ...comment, images } : comment];
        });
      },
      signal,
    });
  }

  /** Register a workspace file as an artifact version so it can hold comment threads. */
  public async createCommentTarget(
    workspaceId: string,
    input: { path: string; session_id: string },
    signal?: AbortSignal,
  ): Promise<CommentTarget> {
    const result = await this.transport.request({
      method: 'POST',
      path: `/v1/workspaces/${encodeURIComponent(workspaceId)}/comment-targets`,
      body: input,
      decode: (value) => z.object({ artifact: commentTargetSchema }).parse(value),
      signal,
    });
    return result.artifact;
  }

  /** The artifact's threads, re-anchored to its newest version. */
  public async commentThreads(
    artifactId: string,
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<CommentThreadList> {
    const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/artifacts/${encodeURIComponent(artifactId)}/threads${query}`,
      decode: (value) => threadListSchema.parse(value),
      signal,
    });
    return result as CommentThreadList;
  }

  /** Keep unsent marks as the draft on one artifact version. */
  public async saveCommentDrafts(
    artifactId: string,
    input: {
      session_id: string;
      expected_version: number;
      expected_sha256: string;
      marks: CommentMarkInput[];
    },
    signal?: AbortSignal,
  ): Promise<ArtifactReview[]> {
    const result = await this.transport.request({
      method: 'PUT',
      path: `/v1/artifacts/${encodeURIComponent(artifactId)}/comment-drafts`,
      body: input,
      decode: (value) => z.object({ drafts: z.array(artifactReviewSchema) }).parse(value),
      signal,
    });
    return result.drafts as ArtifactReview[];
  }

  /** Send one select session's marks on an artifact version as one agent turn. */
  public async sendCommentSession(
    sessionId: string,
    input: {
      artifact_id: string;
      expected_version: number;
      expected_sha256: string;
      marks: CommentMarkInput[];
      idempotency_key: string;
      allow_historical?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<SentCommentSession> {
    const result = await this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/comment-sessions`,
      body: input,
      decode: (value) => sentSessionSchema.parse(value),
      signal,
    });
    return result as SentCommentSession;
  }

  /** A region or element thread's crop (PNG) on its own version or on the newest one. */
  public commentCrop(
    threadId: string,
    side: 'before' | 'after',
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    return readBytesPath(
      this.transport,
      `/v1/document-threads/${encodeURIComponent(threadId)}/crop?side=${side}`,
      signal,
    );
  }
}
