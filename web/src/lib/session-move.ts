import { t } from '@lingui/core/macro';
import type { QueryClient } from '@tanstack/react-query';
import { compareIsoTimestamps, TransportError, type Session } from '@clio/core/v3';
import { isManagedChildSession } from '@/lib/session-state';

export interface SessionMoveRepair {
  targetWorkspaceId: string;
  fromWorkspaceId?: string;
}

const MAX_REPAIR_ENTRIES = 100;

const sessionMoveRepairs = new Map<string, SessionMoveRepair>();
const repairListeners = new Set<() => void>();

function repairKey(scope: string, sessionId: string): string {
  return `${scope}\0${sessionId}`;
}

function notifyRepairListeners(): void {
  for (const listener of repairListeners) listener();
}

function transportErrorOf(error: unknown): TransportError | undefined {
  if (error instanceof TransportError) return error;
  if (error instanceof Error && error.cause instanceof TransportError) return error.cause;
  return undefined;
}

function isRestoreUnconfirmed(details: unknown): boolean {
  if (!details || typeof details !== 'object') return false;
  return (details as { restore_unconfirmed?: unknown }).restore_unconfirmed === true;
}

function isGenericStatusMessage(message: string): boolean {
  const trimmed = message.trim();
  return trimmed.length === 0 || /^Request failed with \d+$/u.test(trimmed);
}

/** Conversations and user branches move; agent and side sessions travel with their conversation. */
export function canMoveSession(
  session: Pick<Session, 'parent_session_id' | 'session_kind'> | undefined,
): boolean {
  if (!session) return false;
  const kind = session.session_kind ?? 'conversation';
  return (kind === 'conversation' || kind === 'branch') && !isManagedChildSession(session);
}

/**
 * True when the service reports an interrupted move that kept both copies and
 * supports retrying the same target workspace to finish repairing the tree.
 */
export function isRecoverableSessionMoveFailure(error: unknown): boolean {
  const transportError = transportErrorOf(error);
  return (
    transportError !== undefined &&
    transportError.status === 503 &&
    transportError.code === 'session_move_write_failed' &&
    isRestoreUnconfirmed(transportError.details)
  );
}

export function subscribeSessionMoveRepairs(listener: () => void): () => void {
  repairListeners.add(listener);
  return () => {
    repairListeners.delete(listener);
  };
}

export function getSessionMoveRepair(
  scope: string,
  sessionId: string,
): SessionMoveRepair | undefined {
  return sessionMoveRepairs.get(repairKey(scope, sessionId));
}

export function recordSessionMoveRepair(
  scope: string,
  sessionId: string,
  repair: SessionMoveRepair,
): void {
  const key = repairKey(scope, sessionId);
  const existing = sessionMoveRepairs.get(key);
  const preservedFrom =
    existing &&
    existing.targetWorkspaceId === repair.targetWorkspaceId &&
    existing.fromWorkspaceId &&
    existing.fromWorkspaceId !== repair.targetWorkspaceId
      ? existing.fromWorkspaceId
      : repair.fromWorkspaceId;
  sessionMoveRepairs.delete(key);
  sessionMoveRepairs.set(key, {
    targetWorkspaceId: repair.targetWorkspaceId,
    ...(preservedFrom ? { fromWorkspaceId: preservedFrom } : {}),
  });
  while (sessionMoveRepairs.size > MAX_REPAIR_ENTRIES) {
    const oldest = sessionMoveRepairs.keys().next().value;
    if (oldest === undefined) break;
    sessionMoveRepairs.delete(oldest);
  }
  notifyRepairListeners();
}

export function clearSessionMoveRepair(
  scope: string,
  sessionId: string,
): SessionMoveRepair | undefined {
  const key = repairKey(scope, sessionId);
  const existing = sessionMoveRepairs.get(key);
  if (!existing) return undefined;
  sessionMoveRepairs.delete(key);
  notifyRepairListeners();
  return existing;
}

export const SESSION_MOVE_CACHE_NAMESPACES = [
  'sessions',
  'session-pages',
  'session-directory',
] as const;

export function isSessionMoveCacheNamespace(value: unknown): boolean {
  return (
    value === 'sessions' || value === 'session-pages' || value === 'session-directory'
  );
}

type SessionRelation = Pick<
  Session,
  'id' | 'parent_session_id' | 'session_kind' | 'workspace_id'
> & {
  updated_at?: string;
};

interface RankedSessionRelation {
  session: SessionRelation;
  invalidated: boolean;
  dataUpdatedAt: number;
  priority: number;
}

function querySourcePriority(queryKey: readonly unknown[]): number {
  const namespace = queryKey[0];
  if (namespace === 'sessions') return queryKey[2] === 'family' ? 3 : 2;
  if (namespace === 'session-pages') return 1;
  return 0;
}

function isFresherSession(
  incoming: RankedSessionRelation,
  existing: RankedSessionRelation,
): boolean {
  if (incoming.invalidated !== existing.invalidated) return !incoming.invalidated;
  const timestampOrder = compareIsoTimestamps(
    incoming.session.updated_at,
    existing.session.updated_at,
  );
  if (timestampOrder !== null && timestampOrder !== 0) return timestampOrder > 0;
  if (incoming.dataUpdatedAt !== existing.dataUpdatedAt) {
    return incoming.dataUpdatedAt > existing.dataUpdatedAt;
  }
  return incoming.priority > existing.priority;
}

function collectSessionsFromValue(
  value: unknown,
  into: Map<string, RankedSessionRelation>,
  meta: Omit<RankedSessionRelation, 'session'>,
  depth: number,
): void {
  if (depth > 6 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectSessionsFromValue(item, into, meta, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id === 'string' && typeof record.workspace_id === 'string') {
    const incoming: RankedSessionRelation = {
      session: {
        id: record.id,
        workspace_id: record.workspace_id,
        parent_session_id:
          typeof record.parent_session_id === 'string' ? record.parent_session_id : undefined,
        session_kind: record.session_kind as Session['session_kind'],
        updated_at: typeof record.updated_at === 'string' ? record.updated_at : undefined,
      },
      ...meta,
    };
    const existing = into.get(record.id);
    if (!existing || isFresherSession(incoming, existing)) {
      into.set(record.id, incoming);
    }
    return;
  }
  for (const key of ['sessions', 'pages', 'items']) {
    if (key in record) collectSessionsFromValue(record[key], into, meta, depth + 1);
  }
}

/**
 * Collect known sessions for the active endpoint from query cache plus live
 * store overrides, keeping the freshest view of each session by invalidation
 * state, server `updated_at`, query `dataUpdatedAt`, and namespace authority.
 */
export function collectKnownSessions(
  queryClient: QueryClient,
  endpoint: string,
  liveSessions: Record<string, Session>,
  options?: { includeInvalidated?: boolean },
): Map<string, SessionRelation> {
  const includeInvalidated = options?.includeInvalidated === true;
  const ranked = new Map<string, RankedSessionRelation>();
  const cache = queryClient.getQueryCache();
  for (const namespace of SESSION_MOVE_CACHE_NAMESPACES) {
    for (const query of cache.findAll({ queryKey: [namespace, endpoint] })) {
      if (query.state.data === undefined) continue;
      const invalidated = query.state.isInvalidated;
      if (invalidated && !includeInvalidated) continue;
      collectSessionsFromValue(
        query.state.data,
        ranked,
        {
          invalidated,
          dataUpdatedAt: query.state.dataUpdatedAt,
          priority: querySourcePriority(query.queryKey),
        },
        0,
      );
    }
  }
  for (const session of Object.values(liveSessions)) {
    const existing = ranked.get(session.id);
    if (existing && !existing.invalidated) {
      const timestampOrder = compareIsoTimestamps(session.updated_at, existing.session.updated_at);
      if (timestampOrder !== null && timestampOrder < 0) continue;
    }
    ranked.set(session.id, {
      session,
      invalidated: false,
      dataUpdatedAt: Number.MAX_SAFE_INTEGER,
      priority: 4,
    });
  }
  const known = new Map<string, SessionRelation>();
  for (const [id, entry] of ranked) {
    known.set(id, entry.session);
  }
  return known;
}

/** Owned managed descendants (agent/side/lookup, never user branches) that travel with `parentId`. */
export function ownedManagedChildren(
  parentId: string,
  sessions: Iterable<SessionRelation>,
): SessionRelation[] {
  const byParent = new Map<string, SessionRelation[]>();
  for (const candidate of sessions) {
    if (!isManagedChildSession(candidate) || !candidate.parent_session_id) continue;
    const list = byParent.get(candidate.parent_session_id);
    if (list) list.push(candidate);
    else byParent.set(candidate.parent_session_id, [candidate]);
  }
  const owned: SessionRelation[] = [];
  const seen = new Set<string>([parentId]);
  const queue = [parentId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const child of byParent.get(current) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      owned.push(child);
      queue.push(child.id);
    }
  }
  return owned;
}

/** True when any owned managed child sits in a different workspace than `session`. */
export function hasSplitManagedChild(
  session: Pick<Session, 'id' | 'workspace_id'>,
  sessions: Iterable<SessionRelation>,
): boolean {
  return ownedManagedChildren(session.id, sessions).some(
    (child) => child.workspace_id !== session.workspace_id,
  );
}

/** The words for a refused move, from the service's error code. */
export function sessionMoveFailure(error: unknown): Error {
  const transportError = transportErrorOf(error);
  if (!transportError) {
    return error instanceof Error ? error : new Error(String(error));
  }
  if (isRecoverableSessionMoveFailure(transportError)) {
    return new Error(
      t`The move did not finish and both copies were kept. Open Move to and retry the same workspace to repair it.`,
      { cause: transportError },
    );
  }
  switch (transportError.code) {
    case 'session_has_active_work':
      return new Error('Still working. Move it when it finishes.', {
        cause: transportError,
      });
    case 'move_not_allowed':
      return new Error('Agent and side conversations move with the conversation they belong to.', {
        cause: transportError,
      });
    case 'not_found':
      return new Error('This conversation or that workspace is no longer available.', {
        cause: transportError,
      });
    case 'session_move_tool_output_relocate_failed':
      return isGenericStatusMessage(transportError.message)
        ? new Error(
            t`Could not move saved tool outputs to the target workspace. Nothing was moved.`,
            { cause: transportError },
          )
        : transportError;
    default:
      return transportError;
  }
}

/** Where the service says the conversation came from, when it recorded the move. */
export function movedFromWorkspace(session: Session): string | undefined {
  const move = session.metadata?.last_workspace_move;
  if (!move || typeof move !== 'object') return undefined;
  const from = (move as { from_workspace_id?: unknown }).from_workspace_id;
  return typeof from === 'string' ? from : undefined;
}
