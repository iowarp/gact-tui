import {
  a2uiSurfaceSchema,
  artifactSchema,
  messageSchema,
  pendingInteractionOrDegradedSchema,
  sessionSchema,
  subagentSchema,
  taskSchema,
  toolInvocationSchema,
  workspaceSchema,
  type PendingInteraction,
  type TranscriptSnapshot,
  type Session,
  type Workspace,
} from '@clio/core/v3';
import { z } from 'zod';
import { SESSION_CACHE_POLICY } from './session-cache-retention';

const CACHE_VERSION = 'v1';
const MAX_TRANSCRIPT_MESSAGES = 16;
const MAX_TRANSCRIPT_CACHE_CHARS = 900_000;

const transcriptCacheSchema = z.object({
  cursor: z.string().optional(),
  messages: z.array(messageSchema),
  tools: z.array(toolInvocationSchema),
  tasks: z.array(taskSchema),
  subagents: z.array(subagentSchema),
  artifacts: z.array(artifactSchema),
  surfaces: z.array(a2uiSurfaceSchema),
});

function cacheKey(endpoint: string, kind: string, id = ''): string {
  return `clio.reload.${CACHE_VERSION}:${encodeURIComponent(endpoint)}:${kind}:${encodeURIComponent(id)}`;
}

function readCache<T>(key: string, schema: z.ZodType<T>): T | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const value = window.sessionStorage.getItem(key);
    if (!value) return undefined;
    const parsed = schema.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
    window.sessionStorage.removeItem(key);
  } catch {
    // A stale or unavailable browser cache may never block authoritative reads.
  }
  return undefined;
}

function writeCache(key: string, value: unknown): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Storage limits and privacy modes degrade to the existing network-first path.
    return false;
  }
}

/** Returns the last validated workspace list for immediate reload chrome. */
export function readReloadWorkspaces(endpoint: string): Workspace[] | undefined {
  return readCache(cacheKey(endpoint, 'workspaces'), workspaceSchema.array()) as
    | Workspace[]
    | undefined;
}

/** Keeps a tab-scoped workspace list available across a browser reload. */
export function writeReloadWorkspaces(endpoint: string, workspaces: readonly Workspace[]): void {
  writeCache(cacheKey(endpoint, 'workspaces'), workspaces);
}

/** Returns the last validated session list for one workspace. */
export function readReloadSessions(endpoint: string, workspaceId: string): Session[] | undefined {
  return readCache(cacheKey(endpoint, 'sessions', workspaceId), sessionSchema.array()) as
    | Session[]
    | undefined;
}

/** Keeps one workspace's navigation and active session metadata warm on reload. */
export function writeReloadSessions(
  endpoint: string,
  workspaceId: string,
  sessions: readonly Session[],
): void {
  writeCache(cacheKey(endpoint, 'sessions', workspaceId), sessions);
}

/** Returns whether a warm reload session list is still present for this key. */
export function hasReloadSessions(endpoint: string, workspaceId: string): boolean {
  if (typeof window === 'undefined' || !workspaceId) return false;
  try {
    return window.sessionStorage.getItem(cacheKey(endpoint, 'sessions', workspaceId)) !== null;
  } catch {
    return false;
  }
}

/** Retire a disposable reload session list alongside normalized and query data. */
export function dropReloadSessions(endpoint: string, workspaceId: string): void {
  if (typeof window === 'undefined' || !workspaceId) return;
  try {
    window.sessionStorage.removeItem(cacheKey(endpoint, 'sessions', workspaceId));
  } catch {
    /* Browser storage may be unavailable. */
  }
}

/** Returns the last cross-workspace session index for immediate navigation. */
export function readReloadAllSessions(endpoint: string): Session[] | undefined {
  return readCache(cacheKey(endpoint, 'all-sessions'), sessionSchema.array()) as
    | Session[]
    | undefined;
}

/** Keeps the cross-workspace session index warm for one browser tab. */
export function writeReloadAllSessions(endpoint: string, sessions: readonly Session[]): void {
  writeCache(cacheKey(endpoint, 'all-sessions'), sessions);
}

/** Returns the last validated pending interactions for an attended session on reload (#7). */
export function readReloadInteractions(
  endpoint: string,
  sessionId: string,
): PendingInteraction[] | undefined {
  if (!sessionId) return undefined;
  return readCache(
    cacheKey(endpoint, 'interactions', sessionId),
    pendingInteractionOrDegradedSchema.array(),
  ) as PendingInteraction[] | undefined;
}

/** Keeps an attended session's pending approvals and questions warm across a browser reload (#7). */
export function writeReloadInteractions(
  endpoint: string,
  sessionId: string,
  interactions: readonly PendingInteraction[],
): void {
  if (!sessionId) return;
  writeCache(cacheKey(endpoint, 'interactions', sessionId), interactions);
}

/** Returns a bounded, validated transcript tail while the authoritative snapshot loads. */
export function readReloadTranscript(
  endpoint: string,
  sessionId: string,
): TranscriptSnapshot | undefined {
  const key = cacheKey(endpoint, 'transcript', sessionId);
  try {
    const writtenAt = Number(window.sessionStorage.getItem(`${key}:used-at`) || 0);
    if (!writtenAt || Date.now() - writtenAt >= SESSION_CACHE_POLICY.idleMs) {
      dropReloadTranscript(endpoint, sessionId);
      return undefined;
    }
  } catch {
    return undefined;
  }
  const cached = readCache(cacheKey(endpoint, 'transcript', sessionId), transcriptCacheSchema);
  return cached as TranscriptSnapshot | undefined;
}

/** Stores complete recent messages and their referenced entities without retaining full history. */
export function writeReloadTranscript(
  endpoint: string,
  sessionId: string,
  transcript: TranscriptSnapshot,
): void {
  let messages = transcript.messages.slice(-MAX_TRANSCRIPT_MESSAGES);
  let candidate = transcriptTail(transcript, messages);
  while (messages.length > 0 && JSON.stringify(candidate).length > MAX_TRANSCRIPT_CACHE_CHARS) {
    messages = messages.slice(1);
    candidate = transcriptTail(transcript, messages);
  }
  if (writeCache(cacheKey(endpoint, 'transcript', sessionId), candidate)) {
    touchReloadTranscript(endpoint, sessionId);
  }
}

/** Keep the reload tail for the idle interval after leaving a session. */
export function touchReloadTranscript(endpoint: string, sessionId: string): void {
  if (!endpoint || !sessionId || !hasReloadTranscript(endpoint, sessionId)) return;
  try {
    window.sessionStorage.setItem(
      `${cacheKey(endpoint, 'transcript', sessionId)}:used-at`,
      String(Date.now()),
    );
  } catch {
    /* Browser storage is optional; authoritative reads remain available. */
  }
}

/** Returns whether a warm reload transcript tail is still present for this session. */
export function hasReloadTranscript(endpoint: string, sessionId: string): boolean {
  if (typeof window === 'undefined' || !endpoint || !sessionId) return false;
  try {
    return window.sessionStorage.getItem(cacheKey(endpoint, 'transcript', sessionId)) !== null;
  } catch {
    return false;
  }
}

const retiredTranscriptSnapshots = new WeakSet<object>();

/** Returns whether a cached transcript page predates an acknowledged history removal. */
export function isTranscriptSnapshotRetired(snapshot: unknown): boolean {
  return Boolean(
    snapshot && typeof snapshot === 'object' && retiredTranscriptSnapshots.has(snapshot),
  );
}

/** Retire the disposable reload tail alongside normalized and query data. */
export function dropReloadTranscript(endpoint: string, sessionId: string): void {
  if (typeof window === 'undefined' || !endpoint || !sessionId) return;
  try {
    const key = cacheKey(endpoint, 'transcript', sessionId);
    window.sessionStorage.removeItem(key);
    window.sessionStorage.removeItem(`${key}:used-at`);
  } catch {
    /* Browser storage may be unavailable. */
  }
}

/**
 * Retire both the tab's reload snapshot and any in-memory cached transcript page
 * that predates an acknowledged history removal, so an interrupted follow-up
 * read cannot re-admit discarded messages on remount or session switch.
 */
export function retireReloadTranscript(
  endpoint: string,
  sessionId: string,
  cachedSnapshot?: unknown,
): void {
  dropReloadTranscript(endpoint, sessionId);
  if (cachedSnapshot && typeof cachedSnapshot === 'object') {
    retiredTranscriptSnapshots.add(cachedSnapshot);
  }
}

function transcriptTail(
  transcript: TranscriptSnapshot,
  messages: TranscriptSnapshot['messages'],
): TranscriptSnapshot {
  const referenced = new Set(
    messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        Object.entries(block)
          .filter(([key, value]) => key.endsWith('_id') && typeof value === 'string')
          .map(([, value]) => value as string),
      ),
    ),
  );
  return {
    cursor: transcript.cursor,
    messages,
    tools: transcript.tools.filter((item) => referenced.has(item.id)),
    tasks: transcript.tasks.filter((item) => referenced.has(item.id)),
    subagents: transcript.subagents.filter((item) => referenced.has(item.id)),
    artifacts: transcript.artifacts.filter((item) => referenced.has(item.id)),
    surfaces: transcript.surfaces.filter((item) => referenced.has(item.id)),
  };
}
