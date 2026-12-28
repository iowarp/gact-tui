import type { Artifact } from './artifact-domain.js';
import type { EntityState } from './domain.js';

const WINDOW_PRUNED_MAPS = [
  'tools',
  'tasks',
  'subagents',
  'surfaces',
  'a2ui_action_lifecycles',
] as const;

export function artifactProducerString(
  artifact: Pick<Artifact, 'producer'>,
  field: 'message_id' | 'tool_call_id' | 'call_id' | 'session_id',
): string | undefined {
  const value = artifact.producer?.[field];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function isArtifactOwnedByMessages(
  artifact: Pick<Artifact, 'id' | 'producer'>,
  messageIds: ReadonlySet<string>,
  ownedEntityIds: ReadonlySet<string>,
  childSessionIds: ReadonlySet<string>,
): boolean {
  if (ownedEntityIds.has(artifact.id)) return true;
  const producerMessageId = artifactProducerString(artifact, 'message_id');
  if (producerMessageId !== undefined && messageIds.has(producerMessageId)) return true;
  const producerToolCallId = artifactProducerString(artifact, 'tool_call_id');
  if (producerToolCallId !== undefined && ownedEntityIds.has(producerToolCallId)) return true;
  const producerCallId = artifactProducerString(artifact, 'call_id');
  if (producerCallId !== undefined && ownedEntityIds.has(producerCallId)) return true;
  const producerSessionId = artifactProducerString(artifact, 'session_id');
  if (producerSessionId !== undefined && childSessionIds.has(producerSessionId)) return true;
  return false;
}

const ACTIVE_ENTITY_STATES = new Set([
  'running',
  'queued',
  'pending',
  'waiting_user',
  'waiting_permission',
  'stopping',
  'cancellation_requested',
  'pause_requested',
  'paused',
  'recovering',
  'recovery_required',
  'task_state_uncertain',
  'working',
  'input_required',
]);

export function isActiveWorkEntity(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const entityState =
    'state' in value && typeof value.state === 'string'
      ? value.state
      : 'status' in value && typeof value.status === 'string'
        ? value.status
        : undefined;
  return entityState !== undefined && ACTIVE_ENTITY_STATES.has(entityState);
}

const DECIMAL_INT_CURSOR_RE = /^\d+$/u;

export function sessionMessageCursorKey(sessionId: string, messageId: string): string {
  return `${sessionId}\0${messageId}`;
}

export function parseTimelineCursor(
  cursor?: string,
  entityRevision?: number,
): number | null {
  if (typeof cursor === 'string' && DECIMAL_INT_CURSOR_RE.test(cursor)) {
    const parsed = Number(cursor);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  if (
    typeof entityRevision === 'number' &&
    Number.isSafeInteger(entityRevision) &&
    entityRevision > 0
  ) {
    return entityRevision;
  }
  return null;
}

/**
 * Parse a REST transcript snapshot cursor. Unlike transient SSE frames (where
 * missing or zero cursors carry no timeline position), a stored session with
 * an empty replay history explicitly emits `'0'` as its snapshot baseline
 * before any positive event ID (`1`, `2`, ...).
 */
export function parseSnapshotCursor(cursor?: string): number | null {
  if (typeof cursor !== 'string' || !DECIMAL_INT_CURSOR_RE.test(cursor)) return null;
  const parsed = Number(cursor);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function messageSnapshotCursors(
  messages: readonly { id: string; session_id: string }[],
  cursor?: string,
): Record<string, number> {
  const parsed = parseSnapshotCursor(cursor);
  if (parsed === null || messages.length === 0) return {};
  const result: Record<string, number> = {};
  for (const message of messages) {
    result[sessionMessageCursorKey(message.session_id, message.id)] = parsed;
  }
  return result;
}

/**
 * Evict messages of `sessionId` outside `keepMessageIds` together with any
 * session-scoped tool/task/subagent/surface records that are no longer
 * referenced by any remaining message. When `removeOwnedEntities` is true
 * (explicit undo/rewind/delete), entities referenced by the removed messages
 * are evicted even if their local status still looks active. A surface that no
 * evicted message owns stays. Returns `entities` unchanged when nothing is
 * outside the window.
 */
export function pruneSessionTranscriptWindow(
  entities: EntityState,
  sessionId: string,
  keepMessageIds: ReadonlySet<string>,
  options?: {
    removeOwnedEntities?: boolean;
    removedMessageIds?: ReadonlySet<string>;
    rollbackCursor?: number | null;
  },
): EntityState {
  const removeOwnedEntities = options?.removeOwnedEntities ?? false;
  const removed = new Set<string>(options?.removedMessageIds);
  const ownedByRemoved = new Set<string>();
  const keptMessages: EntityState['messages'] = {};
  let messagesRemovedCount = 0;

  for (const [id, message] of Object.entries(entities.messages)) {
    if (message.session_id === sessionId && !keepMessageIds.has(id)) {
      removed.add(id);
      messagesRemovedCount += 1;
      if (removeOwnedEntities) {
        for (const block of message.blocks) {
          for (const [key, value] of Object.entries(block)) {
            if (key.endsWith('_id') && typeof value === 'string') ownedByRemoved.add(value);
          }
        }
      }
      continue;
    }
    keptMessages[id] = message;
  }
  if (removed.size === 0) return entities;

  const referenced = new Set<string>();
  for (const message of Object.values(keptMessages)) {
    referenced.add(message.id);
    for (const block of message.blocks) {
      for (const [key, value] of Object.entries(block)) {
        if (key.endsWith('_id') && typeof value === 'string') referenced.add(value);
      }
    }
  }
  // A surface no evicted message owns is not part of any transcript page, so no
  // page refetch could bring it back: it stays with the conversation.
  const invalidatedRevisions = new Set<string>();
  for (const surface of Object.values(entities.surfaces)) {
    const explicitlyOwnedByRemoved =
      (surface.message_id !== undefined && removed.has(surface.message_id)) ||
      (removeOwnedEntities && ownedByRemoved.has(surface.id));
    if (!explicitlyOwnedByRemoved) {
      referenced.add(surface.id);
      // On explicit rollback, clear stale stream-owned revisions for surviving
      // surfaces of this session so the post-rewind REST transcript refetch can
      // replace pre-rewind wire records instead of being skipped by mergeEntityMap.
      if (removeOwnedEntities && surface.session_id === sessionId) {
        invalidatedRevisions.add(surface.id);
      }
    } else if (removeOwnedEntities && surface.session_id === sessionId) {
      ownedByRemoved.add(surface.id);
      if (referenced.has(surface.id)) {
        invalidatedRevisions.add(surface.id);
      }
    }
  }

  // Track child sessions owned exclusively by removed subagent delegations so
  // explicit rollback evicts delegated child artifacts without affecting
  // retained turns or unrelated sessions.
  const removedChildSessionIds = new Set<string>();
  if (removeOwnedEntities) {
    const keptChildSessionIds = new Set<string>();
    for (const subagent of Object.values(entities.subagents)) {
      if (subagent.session_id !== sessionId || !subagent.child_session_id) continue;
      if (!ownedByRemoved.has(subagent.id) || referenced.has(subagent.id)) {
        keptChildSessionIds.add(subagent.child_session_id);
      }
    }
    for (const subagent of Object.values(entities.subagents)) {
      if (subagent.session_id !== sessionId || !subagent.child_session_id) continue;
      if (
        ownedByRemoved.has(subagent.id) &&
        !referenced.has(subagent.id) &&
        !keptChildSessionIds.has(subagent.child_session_id)
      ) {
        removedChildSessionIds.add(subagent.child_session_id);
      }
    }
  }

  // When explicit rollback runs after the SSE rollback frame has already
  // deleted these messages (so none were still present locally), constrain
  // artifact invalidation to the recorded rollback cursor so concurrent
  // post-rollback replacement artifacts retain stream ownership.
  let artifactInvalidationFloor: number | null =
    options?.rollbackCursor !== undefined ? options.rollbackCursor : null;
  if (removeOwnedEntities && artifactInvalidationFloor === null && messagesRemovedCount === 0) {
    let maxDeletedCursor: number | null = null;
    for (const id of removed) {
      const deletedCursor =
        entities.deleted_message_cursors?.[sessionMessageCursorKey(sessionId, id)];
      if (deletedCursor !== undefined && (maxDeletedCursor === null || deletedCursor > maxDeletedCursor)) {
        maxDeletedCursor = deletedCursor;
      }
    }
    const recordedRollback = entities.rollback_session_cursors?.[sessionId];
    if (
      recordedRollback !== undefined &&
      (maxDeletedCursor === null || recordedRollback > maxDeletedCursor)
    ) {
      maxDeletedCursor = recordedRollback;
    }
    artifactInvalidationFloor = maxDeletedCursor;
  }

  let anyEntityChanged = messagesRemovedCount > 0;
  const next: EntityState = { ...entities, messages: keptMessages };
  for (const map of WINDOW_PRUNED_MAPS) {
    const rows = Reflect.get(entities, map) as Record<string, unknown> | undefined;
    if (!rows) continue;
    let mapChanged = false;
    const kept: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(rows)) {
      if (
        value &&
        typeof value === 'object' &&
        'session_id' in value &&
        value.session_id === sessionId &&
        !referenced.has(id)
      ) {
        if (removeOwnedEntities && ownedByRemoved.has(id)) {
          removed.add(id);
          mapChanged = true;
          continue;
        }
        if (!isActiveWorkEntity(value)) {
          removed.add(id);
          mapChanged = true;
          continue;
        }
      }
      kept[id] = value;
    }
    if (mapChanged) {
      Reflect.set(next, map, kept);
      anyEntityChanged = true;
    }
  }

  // Artifacts are session-wide (including older transcript pages and delegated
  // child outputs): pagination never evicts them. Explicit rollback evicts only
  // artifacts provably owned by removed messages/subagents, and clears stale
  // pre-rollback stream-ownership revisions on surviving unlinked artifacts of
  // `sessionId` so the follow-up authoritative active listing reconciles them
  // without dropping retained older-page outputs or concurrent replacements.
  if (removeOwnedEntities) {
    let artifactsChanged = false;
    const keptArtifacts: EntityState['artifacts'] = {};
    for (const [id, artifact] of Object.entries(entities.artifacts)) {
      if (artifact.session_id !== sessionId) {
        keptArtifacts[id] = artifact;
        continue;
      }
      const artifactCursor = entities.artifact_cursors?.[id];
      const strictlyPostRollback =
        artifactInvalidationFloor !== null &&
        artifactCursor !== undefined &&
        artifactCursor > artifactInvalidationFloor;
      if (
        !strictlyPostRollback &&
        !referenced.has(id) &&
        isArtifactOwnedByMessages(artifact, removed, ownedByRemoved, removedChildSessionIds)
      ) {
        removed.add(id);
        artifactsChanged = true;
        continue;
      }
      keptArtifacts[id] = artifact;
      if (!strictlyPostRollback && !referenced.has(id) && id in entities.revisions) {
        invalidatedRevisions.add(id);
      }
    }
    if (artifactsChanged) {
      next.artifacts = keptArtifacts;
      anyEntityChanged = true;
    }
  }

  const nextRevisions: Record<string, number> = {};
  let revisionsChanged = false;
  for (const [id, revision] of Object.entries(entities.revisions)) {
    if (removed.has(id) || invalidatedRevisions.has(id)) {
      revisionsChanged = true;
      continue;
    }
    nextRevisions[id] = revision;
  }
  if (revisionsChanged) {
    next.revisions = nextRevisions;
    anyEntityChanged = true;
  }

  if (entities.artifact_cursors) {
    const nextArtifactCursors: Record<string, number> = {};
    let artifactCursorsChanged = false;
    for (const [id, cursor] of Object.entries(entities.artifact_cursors)) {
      if (removed.has(id)) {
        artifactCursorsChanged = true;
        continue;
      }
      nextArtifactCursors[id] = cursor;
    }
    if (artifactCursorsChanged) {
      next.artifact_cursors = nextArtifactCursors;
      anyEntityChanged = true;
    }
  }

  if (entities.message_snapshot_cursors) {
    const nextSnapshotCursors: Record<string, number> = {};
    let snapshotChanged = false;
    for (const [key, value] of Object.entries(entities.message_snapshot_cursors)) {
      const prefix = `${sessionId}\0`;
      if (key.startsWith(prefix) && removed.has(key.slice(prefix.length))) {
        snapshotChanged = true;
        continue;
      }
      nextSnapshotCursors[key] = value;
    }
    if (snapshotChanged) {
      next.message_snapshot_cursors = nextSnapshotCursors;
      anyEntityChanged = true;
    }
  }
  return anyEntityChanged ? next : entities;
}

/**
 * Explicitly remove `messageIds` belonging to `sessionId` together with any
 * session-scoped tool/task/subagent/surface/artifact entities owned only by them.
 * Messages belonging to other sessions or branches reusing an id are untouched.
 */
export function removeSessionMessagesFromState(
  entities: EntityState,
  sessionId: string,
  messageIds: readonly string[],
  options?: { rollbackCursor?: number | null },
): EntityState {
  if (messageIds.length === 0) return entities;
  const deleted = new Set(messageIds);
  const keep = new Set(
    Object.values(entities.messages)
      .filter((message) => message.session_id === sessionId && !deleted.has(message.id))
      .map((message) => message.id),
  );
  return pruneSessionTranscriptWindow(entities, sessionId, keep, {
    removeOwnedEntities: true,
    removedMessageIds: deleted,
    rollbackCursor: options?.rollbackCursor,
  });
}
