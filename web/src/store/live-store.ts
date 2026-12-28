import { pruneSessionTranscriptWindow, withoutSessionData } from '@/lib/session-entity-retention';
import {
  artifactProducerString,
  compareIsoTimestamps,
  createEntityState,
  isActiveWorkEntity,
  isArtifactOwnedByMessages,
  mergeVariantRuns,
  isToolExecutionSnapshot,
  parseTimelineCursor,
  removeSessionMessagesFromState,
  sessionMessageCursorKey,
  type VariantRuns,
  type EntityState,
  type StreamState,
  type TransportGap,
  type TransportFrame,
} from '@clio/core/v3';
import { create } from 'zustand';
import { reduceFramesContained } from '@/lib/streaming/frame-reduction';
import { isRegressedTranscriptSnapshot } from '@/lib/streaming/gap-recovery';
import { withoutEntitySessionModelReferences } from '@/lib/session-model-state';

/**
 * Stream gaps kept for diagnostics. Unit: gap records.
 * The store lives for the tab's lifetime, so this bound is what stops a long
 * flapping session from accumulating gap records forever. Raise it only if a
 * diagnosis needs deeper history than the last few reconnects.
 */
export const MAX_RETAINED_FRAME_GAPS = 100;

export interface MergeSnapshotsOptions {
  /** Session whose authoritative snapshot is being merged (prevents empty snapshots from pruning other sessions). */
  sessionId?: string;
}

export interface ReconcileSnapshotsOptions {
  /** Session whose authoritative snapshot is being applied. */
  sessionId?: string;
  /**
   * True only when authoritative timeline-epoch reset evidence was observed
   * (e.g. `stream.gap` with `reason: 'cursor_epoch_reset'`). Clears obsolete
   * pre-restart clear/delete cursors for `sessionId` only while preserving
   * other sessions' protection and ordinary stale-snapshot guards.
   */
  resetTimelineEpoch?: boolean;
  /**
   * True when `snapshot.artifacts` is page-scoped (e.g. a transcript tail page
   * that omits older pages or delegated child artifacts). Evicts artifacts
   * owned by vanished tail turns and clears `sessionId` stream revisions so the
   * follow-up authoritative active listing reconciles them, without erasing
   * retained older-page outputs on reconnect.
   */
  partialArtifacts?: boolean;
}

interface LiveStore {
  entities: EntityState;
  frameGaps: TransportGap[];
  error?: string;
  /**
   * How many session event streams are open. `entities.stream` is written only
   * by an open session stream, so on a route with none (Settings, the connect
   * page) it is stale; the connection indicator reads a service probe instead.
   */
  streamOwners: number;
  /** Session whose stream is currently in the `'live'` state (undefined when connecting/gapped/offline). */
  liveStreamSessionId: string | undefined;
  claimStream: () => void;
  releaseStream: () => void;
  setStreamState: (stream: StreamState, sessionId?: string) => void;
  setStreamError: (error: string) => void;
  /** Applies a batch and returns the frames it could not apply, so callers can report them. */
  applyFrames: (frames: readonly TransportFrame[]) => TransportGap[];
  replaceSnapshots: (snapshot: Partial<EntityState>) => void;
  mergeSnapshots: (snapshot: Partial<EntityState>, options?: MergeSnapshotsOptions) => void;
  /**
   * Like `mergeSnapshots`, but adds rows without dropping those the snapshot
   * does not list: an older transcript page extends the held history.
   */
  addSnapshots: (snapshot: Partial<EntityState>) => void;
  reconcileSnapshots: (
    snapshot: Partial<EntityState>,
    options?: ReconcileSnapshotsOptions,
  ) => void;
  clearSessionModelReferences: () => void;
  /**
   * Merges variant runs rebuilt from the durable trace (a reload) under the
   * live ones: what the stream wrote wins, the trace fills what it never saw.
   */
  hydrateVariantRuns: (runs: VariantRuns) => void;
  /**
   * Sessions whose transcript window has scrolled back past the live tail
   * (newer pages were evicted). While detached, incoming live tail messages are
   * not appended to the old window so the reader never sees a disconnected gap.
   */
  detachedTranscriptSessions: Record<string, true>;
  /**
   * Monotonic counter incremented whenever an authoritative transcript snapshot
   * replaces or clears `entities.messages` store-wide (gap/disconnect reconciliation,
   * tail snapshot replacement, or store reset). Paired with per-session
   * `sessionTranscriptReconcileVersions` via `transcriptReconcileToken` so
   * background `dropSessionData(otherSession)` never resets the active session's
   * paging window, while active-session drops and authoritative replacements still
   * invalidate pending requests and page metadata even at the same cursor.
   */
  transcriptReconcileVersion: number;
  sessionTranscriptReconcileVersions: Record<string, number>;
  setTranscriptWindowDetached: (sessionId: string, detached: boolean) => void;
  /**
   * Evict messages of `sessionId` outside `keepMessageIds` along with their
   * unreferenced tools/tasks/subagents/surfaces so memory stays bounded.
   */
  pruneSessionTranscript: (sessionId: string, keepMessageIds: ReadonlySet<string>) => void;
  /**
   * Remove messages the service deleted (undo, rewind) together with any
   * session-scoped tool/task/subagent/surface records owned only by them.
   * Used for immediate initiating-view removal alongside the stream's
   * `message.deleted` / `session.undo` / `session.rewind` events.
   */
  removeSessionMessages: (sessionId: string, messageIds: readonly string[]) => void;
  /**
   * Evict all cached artifacts (and their revision/cursor entries) for `sessionId`
   * without touching messages, tools, tasks, subagents, surfaces, or other sessions.
   */
  clearSessionArtifacts: (sessionId: string) => void;
  dropSessionData: (sessionId: string) => void;
  reset: () => void;
}

const ENTITY_MAP_KEYS = [
  'workspaces',
  'sessions',
  'runs',
  'messages',
  'tools',
  'approvals',
  'questions',
  'tasks',
  'subagents',
  'artifacts',
  'providers',
  'usage',
  'context',
  'surfaces',
  'infrastructure',
] as const satisfies readonly (keyof EntityState)[];

function isEntityMapKey(key: string): boolean {
  return (ENTITY_MAP_KEYS as readonly string[]).includes(key);
}

/**
 * Entity ids the live stream has written. The stream owns those rows until a
 * gap reconcile clears the revision watermark, so a REST snapshot taken before
 * them must not roll them back or drop them.
 *
 * The watermark is keyed by entity id alone (SPEC §7.8), so the keys ARE the
 * ids — no splitting. An earlier composite `type:id` key made this parse the
 * first colon back out, which mangled every id that legitimately contains one
 * (`sess_1:mcp:geo`).
 */
function streamOwnedIds(revisions: Record<string, number>): Set<string> {
  return new Set(Object.keys(revisions));
}

const LIVE_WORK_ENTITY_MAP_KEYS = new Set(['tasks', 'subagents', 'tools']);

function shouldRetainClearedLiveWork(
  mapKey: string,
  entity: unknown,
  clearedSessionCursors: Readonly<Record<string, number>> | undefined,
): boolean {
  if (!clearedSessionCursors || !LIVE_WORK_ENTITY_MAP_KEYS.has(mapKey)) return false;
  if (!entity || typeof entity !== 'object' || !('session_id' in entity)) return false;
  const sessionId = (entity as { session_id?: unknown }).session_id;
  if (typeof sessionId !== 'string' || !(sessionId in clearedSessionCursors)) return false;
  return isActiveWorkEntity(entity);
}

function mergeEntityMap(
  current: Record<string, unknown>,
  snapshot: Record<string, unknown>,
  streamOwned: ReadonlySet<string>,
  mapKey: string,
  retainUnlisted = false,
  clearedSessionCursors?: Readonly<Record<string, number>>,
  scopedSessionIds?: ReadonlySet<string>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [id, entity] of Object.entries(snapshot)) {
    const previous = current[id];
    const sessionUpdatedAtOrder =
      mapKey === 'sessions' &&
      typeof entity === 'object' &&
      entity !== null &&
      typeof previous === 'object' &&
      previous !== null &&
      'updated_at' in entity &&
      'updated_at' in previous &&
      typeof entity.updated_at === 'string' &&
      typeof previous.updated_at === 'string'
        ? compareIsoTimestamps(entity.updated_at, previous.updated_at)
        : null;
    // A dropped terminal stream frame must not pin a session at "running"
    // forever, and REST-only session metadata updates (such as persisting or
    // clearing external-agent pending_rewind without an SSE frame) bump
    // updated_at monotonically. Accept strictly newer REST session snapshots
    // while keeping older/equal snapshots subordinate to stream ownership.
    const terminalSessionSnapshot =
      sessionUpdatedAtOrder !== null &&
      sessionUpdatedAtOrder >= 0 &&
      typeof entity === 'object' &&
      entity !== null &&
      typeof previous === 'object' &&
      previous !== null &&
      'state' in entity &&
      'state' in previous &&
      ['completed', 'failed', 'cancelled', 'interrupted'].includes(String(entity.state)) &&
      ['queued', 'running', 'waiting_permission', 'waiting_user'].includes(
        String(previous.state),
      );
    const newerSessionSnapshot = sessionUpdatedAtOrder !== null && sessionUpdatedAtOrder > 0;
    const olderSessionSnapshot = sessionUpdatedAtOrder !== null && sessionUpdatedAtOrder < 0;
    const executionSnapshot = mapKey === 'tools' && isToolExecutionSnapshot(previous, entity);
    // A branch copies its parent's rows with the same ids. Stream ownership
    // covers the session the stream wrote, so the snapshot of another session
    // takes the row; otherwise the branch shows an empty conversation.
    const otherSessionSnapshot =
      typeof entity === 'object' &&
      entity !== null &&
      typeof previous === 'object' &&
      previous !== null &&
      'session_id' in entity &&
      'session_id' in previous &&
      entity.session_id !== previous.session_id;
    merged[id] =
      (olderSessionSnapshot && id in current) ||
      (streamOwned.has(id) &&
        id in current &&
        !terminalSessionSnapshot &&
        !newerSessionSnapshot &&
        !executionSnapshot &&
        !otherSessionSnapshot)
        ? previous
        : entity;
  }
  for (const [id, entity] of Object.entries(current)) {
    const belongsToOtherScopedSession =
      mapKey === 'artifacts' &&
      scopedSessionIds !== undefined &&
      scopedSessionIds.size > 0 &&
      typeof entity === 'object' &&
      entity !== null &&
      'session_id' in entity &&
      typeof entity.session_id === 'string' &&
      !scopedSessionIds.has(entity.session_id);
    if (
      !(id in merged) &&
      (retainUnlisted ||
        streamOwned.has(id) ||
        belongsToOtherScopedSession ||
        shouldRetainClearedLiveWork(mapKey, entity, clearedSessionCursors))
    ) {
      merged[id] = entity;
    }
  }
  return merged;
}

const TERMINAL_CHILD_SESSION_STATES = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'stopped',
]);

function retainClearedLiveWorkOnReconcile<T>(
  mapKey: 'tasks' | 'subagents' | 'tools',
  current: Readonly<Record<string, T>>,
  incoming: Readonly<Record<string, T>>,
  clearedSessionCursors: Readonly<Record<string, number>>,
  reconciledSessions: Readonly<Record<string, { state?: string }>>,
): Record<string, T> {
  let merged: Record<string, T> | undefined;
  for (const [id, entity] of Object.entries(current)) {
    if (id in incoming) continue;
    if (!shouldRetainClearedLiveWork(mapKey, entity, clearedSessionCursors)) continue;
    if (
      mapKey === 'subagents' &&
      entity &&
      typeof entity === 'object' &&
      'child_session_id' in entity
    ) {
      const childSessionId = (entity as { child_session_id?: unknown }).child_session_id;
      if (typeof childSessionId === 'string') {
        const childSession = reconciledSessions[childSessionId];
        if (childSession?.state && TERMINAL_CHILD_SESSION_STATES.has(childSession.state)) {
          continue;
        }
      }
    }
    merged ??= { ...incoming };
    merged[id] = entity;
  }
  return merged ?? { ...incoming };
}

function mergeClearedSessionCursors(
  existing: Readonly<Record<string, number>> | undefined,
  incoming: Readonly<Record<string, number>> | undefined,
  resetEpochSessionId?: string,
): Record<string, number> {
  const merged: Record<string, number> = { ...existing };
  if (resetEpochSessionId) {
    delete merged[resetEpochSessionId];
  }
  if (incoming) {
    for (const [sessionId, cursor] of Object.entries(incoming)) {
      const previous = merged[sessionId];
      if (previous === undefined || cursor > previous) merged[sessionId] = cursor;
    }
  }
  return merged;
}

function reconcileDeletedMessageCursors(
  existing: Readonly<Record<string, number>> | undefined,
  incoming: Readonly<Record<string, number>> | undefined,
  reconciledSessionCursors: Readonly<Record<string, number>> | undefined,
  resetEpochSessionId?: string,
): Record<string, number> {
  const merged: Record<string, number> = {};
  if (existing) {
    for (const [key, deletedCursor] of Object.entries(existing)) {
      const sep = key.indexOf('\0');
      const sessionId = sep > 0 ? key.slice(0, sep) : '';
      if (resetEpochSessionId && sessionId === resetEpochSessionId) continue;
      const reconciledFloor = sessionId ? reconciledSessionCursors?.[sessionId] : undefined;
      if (reconciledFloor !== undefined && deletedCursor <= reconciledFloor) continue;
      merged[key] = deletedCursor;
    }
  }
  if (incoming) {
    for (const [key, deletedCursor] of Object.entries(incoming)) {
      const previous = merged[key];
      if (previous === undefined || deletedCursor > previous) merged[key] = deletedCursor;
    }
  }
  return merged;
}

function reconcileFloorCursors(
  existing: Readonly<Record<string, number>> | undefined,
  incoming: Readonly<Record<string, number>> | undefined,
  resetEpochSessionId?: string,
): Record<string, number> {
  const merged: Record<string, number> = { ...existing };
  if (resetEpochSessionId) {
    const nextFloor = incoming?.[resetEpochSessionId];
    if (nextFloor !== undefined) merged[resetEpochSessionId] = nextFloor;
    else delete merged[resetEpochSessionId];
  }
  if (incoming) {
    for (const [sessionId, floor] of Object.entries(incoming)) {
      if (sessionId === resetEpochSessionId) continue;
      const previous = merged[sessionId];
      if (previous === undefined || floor > previous) merged[sessionId] = floor;
    }
  }
  return merged;
}

function reconcileStreamCursors(
  existing: Readonly<Record<string, string>> | undefined,
  incoming: Readonly<Record<string, string>> | undefined,
  resetEpochSessionId?: string,
): Record<string, string> {
  const merged: Record<string, string> = { ...existing };
  if (resetEpochSessionId) {
    const nextCursor = incoming?.[resetEpochSessionId];
    if (nextCursor !== undefined && nextCursor !== '' && nextCursor !== '0') {
      merged[resetEpochSessionId] = nextCursor;
    } else {
      delete merged[resetEpochSessionId];
    }
  }
  if (incoming) {
    for (const [sessionId, cursor] of Object.entries(incoming)) {
      if (sessionId === resetEpochSessionId) continue;
      if (!cursor || cursor === '0') continue;
      const previous = merged[sessionId];
      const prevPos = parseTimelineCursor(previous);
      const nextPos = parseTimelineCursor(cursor);
      if (previous === undefined || prevPos === null || nextPos === null || nextPos >= prevPos) {
        merged[sessionId] = cursor;
      }
    }
  }
  return merged;
}

function reconcileMessageSnapshotCursors(
  existing: Readonly<Record<string, number>> | undefined,
  incoming: Readonly<Record<string, number>> | undefined,
  targetSessionId: string | undefined,
): Record<string, number> {
  if (!targetSessionId) return { ...incoming };
  const merged: Record<string, number> = {};
  const prefix = `${targetSessionId}\0`;
  if (existing) {
    for (const [key, cursor] of Object.entries(existing)) {
      if (!key.startsWith(prefix)) merged[key] = cursor;
    }
  }
  if (incoming) {
    for (const [key, cursor] of Object.entries(incoming)) {
      merged[key] = cursor;
    }
  }
  return merged;
}

function collectSkippedChildSessionIds(
  subagents: EntityState['subagents'] | undefined,
  ownedBySkipped: ReadonlySet<string>,
  referencedByAccepted: ReadonlySet<string>,
): Set<string> {
  const skippedChildSessionIds = new Set<string>();
  if (!subagents) return skippedChildSessionIds;
  const keptChildSessionIds = new Set<string>();
  for (const subagent of Object.values(subagents)) {
    if (!subagent.child_session_id) continue;
    if (!ownedBySkipped.has(subagent.id) || referencedByAccepted.has(subagent.id)) {
      keptChildSessionIds.add(subagent.child_session_id);
    }
  }
  for (const subagent of Object.values(subagents)) {
    if (!subagent.child_session_id) continue;
    if (
      ownedBySkipped.has(subagent.id) &&
      !referencedByAccepted.has(subagent.id) &&
      !keptChildSessionIds.has(subagent.child_session_id)
    ) {
      skippedChildSessionIds.add(subagent.child_session_id);
    }
  }
  return skippedChildSessionIds;
}

function markSkippedSnapshotArtifacts(
  artifacts: EntityState['artifacts'] | undefined,
  skippedMessageIds: ReadonlySet<string>,
  ownedBySkipped: Set<string>,
  skippedChildSessionIds: ReadonlySet<string>,
): void {
  if (!artifacts) return;
  for (const artifact of Object.values(artifacts)) {
    if (
      isArtifactOwnedByMessages(
        artifact,
        skippedMessageIds,
        ownedBySkipped,
        skippedChildSessionIds,
      )
    ) {
      ownedBySkipped.add(artifact.id);
    }
  }
}

function filterArtifactsFromDeletedMessages(
  artifacts: EntityState['artifacts'],
  deletedCursors: Readonly<Record<string, number>> | undefined,
  snapshotCursors: Readonly<Record<string, number>> | undefined,
): EntityState['artifacts'] {
  if (!deletedCursors || Object.keys(deletedCursors).length === 0) return artifacts;
  let filtered = false;
  const kept: EntityState['artifacts'] = {};
  for (const [id, artifact] of Object.entries(artifacts)) {
    const producerMessageId = artifactProducerString(artifact, 'message_id');
    if (producerMessageId !== undefined) {
      const key = sessionMessageCursorKey(artifact.session_id, producerMessageId);
      const delCursor = deletedCursors[key];
      const aliveCursor = snapshotCursors?.[key];
      if (delCursor !== undefined && (aliveCursor === undefined || aliveCursor < delCursor)) {
        filtered = true;
        continue;
      }
    }
    kept[id] = artifact;
  }
  return filtered ? kept : artifacts;
}

function reconcileRollbackSessionCursors(
  existing: Readonly<Record<string, number>> | undefined,
  reconciledSessionCursors: Readonly<Record<string, number>> | undefined,
  resetEpochSessionId?: string,
): Record<string, number> {
  const merged: Record<string, number> = {};
  if (existing) {
    for (const [sessionId, rollbackCursor] of Object.entries(existing)) {
      if (resetEpochSessionId && sessionId === resetEpochSessionId) continue;
      const reconciledFloor = reconciledSessionCursors?.[sessionId];
      if (reconciledFloor !== undefined && rollbackCursor <= reconciledFloor) continue;
      merged[sessionId] = rollbackCursor;
    }
  }
  return merged;
}

function reconcileSessionArtifacts(
  currentEntities: EntityState,
  effectiveSnapshot: Partial<EntityState>,
  targetSessionId: string | undefined,
  partialArtifacts: boolean,
  nextClearedCursors: Readonly<Record<string, number>>,
  nextDeletedCursors: Readonly<Record<string, number>>,
  acceptedCursors: Readonly<Record<string, number>>,
): EntityState['artifacts'] {
  const incoming = filterArtifactsFromDeletedMessages(
    effectiveSnapshot.artifacts ?? {},
    nextDeletedCursors,
    acceptedCursors,
  );
  if (!targetSessionId) return { ...incoming };

  const nextArtifacts: EntityState['artifacts'] = { ...incoming };

  let vanishedMessageIds: Set<string> | undefined;
  let ownedByVanished: Set<string> | undefined;
  let vanishedChildSessionIds: Set<string> | undefined;
  if (partialArtifacts) {
    vanishedMessageIds = new Set<string>();
    ownedByVanished = new Set<string>();
    const incomingMessages = effectiveSnapshot.messages ?? {};
    let tailFloor: string | undefined;
    for (const message of Object.values(incomingMessages)) {
      if (message.session_id !== targetSessionId) continue;
      const order = tailFloor === undefined ? -1 : compareIsoTimestamps(message.created_at, tailFloor);
      if (order !== null && order < 0) {
        tailFloor = message.created_at;
      }
    }
    for (const message of Object.values(currentEntities.messages)) {
      if (message.session_id !== targetSessionId) continue;
      if (message.id in incomingMessages) continue;
      const order = tailFloor === undefined ? 0 : compareIsoTimestamps(message.created_at, tailFloor);
      if (order !== null && order >= 0) {
        vanishedMessageIds.add(message.id);
        for (const block of message.blocks) {
          for (const [field, fieldValue] of Object.entries(block)) {
            if (field.endsWith('_id') && typeof fieldValue === 'string') {
              ownedByVanished.add(fieldValue);
            }
          }
        }
      }
    }
    vanishedChildSessionIds = new Set<string>();
    const keptChildSessionIds = new Set<string>();
    for (const subagent of Object.values(effectiveSnapshot.subagents ?? {})) {
      if (subagent.session_id === targetSessionId && subagent.child_session_id) {
        keptChildSessionIds.add(subagent.child_session_id);
      }
    }
    for (const subagent of Object.values(currentEntities.subagents)) {
      if (subagent.session_id !== targetSessionId || !subagent.child_session_id) continue;
      if (
        ownedByVanished.has(subagent.id) &&
        !(subagent.id in (effectiveSnapshot.subagents ?? {})) &&
        !keptChildSessionIds.has(subagent.child_session_id)
      ) {
        vanishedChildSessionIds.add(subagent.child_session_id);
      }
    }
  }

  const clearedCursor = nextClearedCursors[targetSessionId];
  for (const [id, artifact] of Object.entries(currentEntities.artifacts)) {
    if (id in nextArtifacts) continue;
    if (artifact.session_id !== targetSessionId) {
      // Never erase unrelated sessions' artifacts during a single-session reconcile.
      nextArtifacts[id] = artifact;
      continue;
    }
    if (!partialArtifacts) continue;
    const artifactCursor = currentEntities.artifact_cursors?.[id];
    if (
      clearedCursor !== undefined &&
      (artifactCursor === undefined || artifactCursor <= clearedCursor)
    ) {
      continue;
    }
    const producerMessageId = artifactProducerString(artifact, 'message_id');
    if (
      producerMessageId !== undefined &&
      sessionMessageCursorKey(targetSessionId, producerMessageId) in nextDeletedCursors
    ) {
      continue;
    }
    if (
      vanishedMessageIds &&
      ownedByVanished &&
      vanishedChildSessionIds &&
      isArtifactOwnedByMessages(
        artifact,
        vanishedMessageIds,
        ownedByVanished,
        vanishedChildSessionIds,
      )
    ) {
      continue;
    }
    nextArtifacts[id] = artifact;
  }

  return nextArtifacts;
}

function filterStaleReconcileMessages(
  snapshot: Partial<EntityState>,
  clearedCursors: Readonly<Record<string, number>>,
  deletedCursors: Readonly<Record<string, number>>,
  reconciledCursors: Readonly<Record<string, number>>,
): {
  snapshot: Partial<EntityState>;
  acceptedCursors: Record<string, number>;
} {
  const incomingCursors = snapshot.message_snapshot_cursors;
  if (!snapshot.messages) {
    return { snapshot, acceptedCursors: { ...incomingCursors } };
  }
  const skippedMessageIds = new Set<string>();
  const ownedBySkipped = new Set<string>();
  const referencedByAccepted = new Set<string>();
  const filteredMessages: EntityState['messages'] = {};
  const acceptedCursors: Record<string, number> = {};

  for (const [id, message] of Object.entries(snapshot.messages)) {
    const key = sessionMessageCursorKey(message.session_id, id);
    const snapCursor = incomingCursors?.[key];
    const delCursor = deletedCursors[key];
    const clearCursor = clearedCursors[message.session_id];
    const reconciledCursor = reconciledCursors[message.session_id];
    if (
      (delCursor !== undefined && snapCursor !== undefined && snapCursor < delCursor) ||
      (clearCursor !== undefined && (snapCursor === undefined || snapCursor < clearCursor)) ||
      (reconciledCursor !== undefined &&
        snapCursor !== undefined &&
        snapCursor < reconciledCursor)
    ) {
      skippedMessageIds.add(id);
      for (const block of message.blocks) {
        for (const [field, fieldValue] of Object.entries(block)) {
          if (field.endsWith('_id') && typeof fieldValue === 'string') {
            ownedBySkipped.add(fieldValue);
          }
        }
      }
      continue;
    }
    filteredMessages[id] = message;
    if (snapCursor !== undefined) acceptedCursors[key] = snapCursor;
    for (const block of message.blocks) {
      for (const [field, fieldValue] of Object.entries(block)) {
        if (field.endsWith('_id') && typeof fieldValue === 'string') {
          referencedByAccepted.add(fieldValue);
        }
      }
    }
  }

  if (skippedMessageIds.size === 0) {
    return { snapshot, acceptedCursors };
  }
  if (snapshot.surfaces) {
    for (const surface of Object.values(snapshot.surfaces)) {
      if (surface.message_id && skippedMessageIds.has(surface.message_id)) {
        ownedBySkipped.add(surface.id);
      }
    }
  }
  const skippedChildSessionIds = collectSkippedChildSessionIds(
    snapshot.subagents,
    ownedBySkipped,
    referencedByAccepted,
  );
  markSkippedSnapshotArtifacts(
    snapshot.artifacts,
    skippedMessageIds,
    ownedBySkipped,
    skippedChildSessionIds,
  );
  const filteredSnapshot: Partial<EntityState> = {
    ...snapshot,
    messages: filteredMessages,
  };
  for (const mapKey of MESSAGE_OWNED_SNAPSHOT_MAPS) {
    const rows = snapshot[mapKey];
    if (!rows) continue;
    const kept: Record<string, unknown> = {};
    let mapFiltered = false;
    for (const [rowId, rowValue] of Object.entries(rows)) {
      if (ownedBySkipped.has(rowId) && !referencedByAccepted.has(rowId)) {
        mapFiltered = true;
        continue;
      }
      kept[rowId] = rowValue;
    }
    if (mapFiltered) Reflect.set(filteredSnapshot, mapKey, kept);
  }
  return { snapshot: filteredSnapshot, acceptedCursors };
}

function reconcileSessionMap(
  current: EntityState['sessions'],
  incoming: EntityState['sessions'],
): EntityState['sessions'] {
  const reconciled: EntityState['sessions'] = {};
  for (const [id, session] of Object.entries(incoming)) {
    const existing = current[id];
    const order =
      existing && typeof session.updated_at === 'string' && typeof existing.updated_at === 'string'
        ? compareIsoTimestamps(session.updated_at, existing.updated_at)
        : null;
    reconciled[id] = order !== null && order < 0 ? existing : session;
  }
  return reconciled;
}

/** `a2ui.action.*` statuses that will never change again — see below. */
const TERMINAL_A2UI_LIFECYCLE_STATUSES = new Set(['consumed', 'failed', 'duplicate']);

const MESSAGE_OWNED_SNAPSHOT_MAPS = ['tools', 'tasks', 'subagents', 'artifacts', 'surfaces'] as const;

function mergedState(
  state: LiveStore,
  snapshot: Partial<EntityState>,
  retainUnlisted: boolean,
  options?: MergeSnapshotsOptions,
): Partial<LiveStore> {
  const streamOwned = streamOwnedIds(state.entities.revisions);
  const entities: EntityState = { ...state.entities };

  // Filter stale pre-deletion REST messages (and entities owned solely by them)
  // while advancing alive cursor watermarks for accepted snapshot messages.
  let effectiveSnapshot = snapshot;
  const incomingCursors = snapshot.message_snapshot_cursors;
  if (snapshot.messages || incomingCursors) {
    const existingDeleted = state.entities.deleted_message_cursors ?? {};
    const existingCleared = state.entities.cleared_session_cursors ?? {};
    const existingReconciled = state.entities.reconciled_session_cursors ?? {};
    let nextSnapshotCursors = state.entities.message_snapshot_cursors
      ? { ...state.entities.message_snapshot_cursors }
      : undefined;
    let nextDeletedCursors: Record<string, number> | undefined;
    let snapshotCursorsChanged = false;
    let deletedCursorsChanged = false;

    if (snapshot.messages) {
      const skippedMessageIds = new Set<string>();
      const ownedBySkipped = new Set<string>();
      const referencedByAccepted = new Set<string>();
      const filteredMessages: EntityState['messages'] = {};

      for (const [id, message] of Object.entries(snapshot.messages)) {
        const key = sessionMessageCursorKey(message.session_id, id);
        const snapCursor = incomingCursors?.[key];
        const delCursor = existingDeleted[key];
        const clearCursor = existingCleared[message.session_id];
        const reconciledCursor = existingReconciled[message.session_id];
        if (
          (delCursor !== undefined && snapCursor !== undefined && snapCursor < delCursor) ||
          (clearCursor !== undefined && (snapCursor === undefined || snapCursor < clearCursor)) ||
          (reconciledCursor !== undefined &&
            snapCursor !== undefined &&
            snapCursor < reconciledCursor)
        ) {
          skippedMessageIds.add(id);
          for (const block of message.blocks) {
            for (const [field, fieldValue] of Object.entries(block)) {
              if (field.endsWith('_id') && typeof fieldValue === 'string') {
                ownedBySkipped.add(fieldValue);
              }
            }
          }
          continue;
        }
        filteredMessages[id] = message;
        for (const block of message.blocks) {
          for (const [field, fieldValue] of Object.entries(block)) {
            if (field.endsWith('_id') && typeof fieldValue === 'string') {
              referencedByAccepted.add(fieldValue);
            }
          }
        }
        if (snapCursor !== undefined) {
          nextSnapshotCursors ??= {};
          const prevSnap = nextSnapshotCursors[key];
          if (prevSnap === undefined || snapCursor > prevSnap) {
            nextSnapshotCursors[key] = snapCursor;
            snapshotCursorsChanged = true;
          }
          if (delCursor !== undefined) {
            nextDeletedCursors ??= { ...existingDeleted };
            delete nextDeletedCursors[key];
            deletedCursorsChanged = true;
          }
        }
      }

      if (skippedMessageIds.size > 0) {
        if (snapshot.surfaces) {
          for (const surface of Object.values(snapshot.surfaces)) {
            if (surface.message_id && skippedMessageIds.has(surface.message_id)) {
              ownedBySkipped.add(surface.id);
            }
          }
        }
        const skippedChildSessionIds = collectSkippedChildSessionIds(
          snapshot.subagents,
          ownedBySkipped,
          referencedByAccepted,
        );
        markSkippedSnapshotArtifacts(
          snapshot.artifacts,
          skippedMessageIds,
          ownedBySkipped,
          skippedChildSessionIds,
        );
        const filteredSnapshot: Partial<EntityState> = {
          ...snapshot,
          messages: filteredMessages,
        };
        for (const mapKey of MESSAGE_OWNED_SNAPSHOT_MAPS) {
          const rows = snapshot[mapKey];
          if (!rows) continue;
          const kept: Record<string, unknown> = {};
          let mapFiltered = false;
          for (const [rowId, rowValue] of Object.entries(rows)) {
            if (ownedBySkipped.has(rowId) && !referencedByAccepted.has(rowId)) {
              mapFiltered = true;
              continue;
            }
            kept[rowId] = rowValue;
          }
          if (mapFiltered) Reflect.set(filteredSnapshot, mapKey, kept);
        }
        effectiveSnapshot = filteredSnapshot;
      }
    } else if (incomingCursors) {
      for (const [key, snapCursor] of Object.entries(incomingCursors)) {
        const sep = key.indexOf('\0');
        const sessionId = sep > 0 ? key.slice(0, sep) : '';
        const delCursor = existingDeleted[key];
        const clearCursor = sessionId ? existingCleared[sessionId] : undefined;
        const reconciledCursor = sessionId ? existingReconciled[sessionId] : undefined;
        if (
          (delCursor !== undefined && snapCursor < delCursor) ||
          (clearCursor !== undefined && snapCursor < clearCursor) ||
          (reconciledCursor !== undefined && snapCursor < reconciledCursor)
        ) {
          continue;
        }
        nextSnapshotCursors ??= {};
        const prevSnap = nextSnapshotCursors[key];
        if (prevSnap === undefined || snapCursor > prevSnap) {
          nextSnapshotCursors[key] = snapCursor;
          snapshotCursorsChanged = true;
        }
        if (delCursor !== undefined) {
          nextDeletedCursors ??= { ...existingDeleted };
          delete nextDeletedCursors[key];
          deletedCursorsChanged = true;
        }
      }
    }

    if (snapshotCursorsChanged && nextSnapshotCursors) {
      entities.message_snapshot_cursors = nextSnapshotCursors;
    }
    if (deletedCursorsChanged && nextDeletedCursors) {
      entities.deleted_message_cursors = nextDeletedCursors;
    }
  }

  if (effectiveSnapshot.artifacts) {
    const filteredArtifacts = filterArtifactsFromDeletedMessages(
      effectiveSnapshot.artifacts,
      entities.deleted_message_cursors,
      entities.message_snapshot_cursors,
    );
    if (filteredArtifacts !== effectiveSnapshot.artifacts) {
      effectiveSnapshot = { ...effectiveSnapshot, artifacts: filteredArtifacts };
    }
  }

  let artifactScopeSessionIds: Set<string> | undefined;
  if (!retainUnlisted && effectiveSnapshot.artifacts !== undefined) {
    const inferred = new Set<string>();
    if (options?.sessionId) {
      inferred.add(options.sessionId);
    } else {
      for (const message of Object.values(effectiveSnapshot.messages ?? {})) {
        inferred.add(message.session_id);
      }
      for (const artifact of Object.values(effectiveSnapshot.artifacts)) {
        inferred.add(artifact.session_id);
      }
    }
    if (inferred.size > 0) artifactScopeSessionIds = inferred;
  }

  for (const [key, value] of Object.entries(effectiveSnapshot)) {
    if (
      key === 'message_snapshot_cursors' ||
      key === 'deleted_message_cursors' ||
      key === 'cleared_session_cursors' ||
      key === 'rollback_session_cursors' ||
      key === 'artifact_cursors'
    ) {
      continue;
    }
    if (isEntityMapKey(key) && value) {
      Reflect.set(
        entities,
        key,
        mergeEntityMap(
          (Reflect.get(state.entities, key) ?? {}) as Record<string, unknown>,
          value as Record<string, unknown>,
          streamOwned,
          key,
          retainUnlisted,
          state.entities.cleared_session_cursors,
          key === 'artifacts' ? artifactScopeSessionIds : undefined,
        ),
      );
    } else {
      Reflect.set(entities, key, value);
    }
  }
  return { entities, error: undefined };
}

/**
 * `a2ui_action_lifecycles` (the action-lifecycle footer's data) is
 * stream-only — no REST endpoint returns it, so a `reconcileSnapshots`
 * snapshot never carries it, and the plain `{...state.entities, ...snapshot}`
 * spread below would otherwise leave a non-terminal status (`received`/
 * `delivered`) exactly as it was before the gap: a footer reading "received"
 * could show that forever after a reconnect, even though the true status may
 * have moved on or the events may simply never arrive again (S8 gact-tui#409
 * item 4, adversarial finding). A reconcile is the client's only honest
 * admission that it lost the thread — resident non-terminal entries are
 * remapped to the schema's own `unknown` status, which the footer already
 * renders as words ("... status unknown", `a2ui-action-lifecycle.tsx`).
 * Terminal statuses are left alone: they are true regardless of a gap.
 */
function markNonTerminalA2uiLifecyclesUnknown(
  lifecycles: EntityState['a2ui_action_lifecycles'],
): EntityState['a2ui_action_lifecycles'] {
  const entries = Object.entries(lifecycles);
  if (entries.every(([, lifecycle]) => TERMINAL_A2UI_LIFECYCLE_STATUSES.has(lifecycle.status))) {
    return lifecycles;
  }
  return Object.fromEntries(
    entries.map(([surfaceId, lifecycle]) =>
      TERMINAL_A2UI_LIFECYCLE_STATUSES.has(lifecycle.status)
        ? [surfaceId, lifecycle]
        : [surfaceId, { ...lifecycle, status: 'unknown' as const }],
    ),
  );
}

/**
 * The store before any stream has run. Nothing has failed yet, so the stream reads
 * "Connecting" rather than the core reducer's neutral "offline".
 */
function unconnectedEntities(): EntityState {
  return { ...createEntityState(), stream: 'connecting' };
}

/**
 * Effective transcript invalidation token for `sessionId`.
 * Whole-store replacements advance the global counter (clearing per-session counters
 * without collision because the prefix strictly increases); `dropSessionData(sid)`
 * advances only `sid`'s counter so background retention expiry of another session
 * leaves the active session's paging window untouched.
 */
export function transcriptReconcileToken(
  state: Pick<LiveStore, 'transcriptReconcileVersion' | 'sessionTranscriptReconcileVersions'>,
  sessionId: string | undefined,
): string {
  const sessionVersion = sessionId ? (state.sessionTranscriptReconcileVersions[sessionId] ?? 0) : 0;
  return `${state.transcriptReconcileVersion}:${sessionVersion}`;
}

function analyzeHistoryRemovals(
  base: EntityState,
  frames: readonly TransportFrame[],
  gaps: readonly TransportGap[],
): { invalidatedSessionIds: string[]; clearedSessionIds: Set<string> } {
  const refusedKeys =
    gaps.length > 0 ? new Set(gaps.map((gap) => `${gap.event_name}\0${gap.cursor}`)) : null;
  const processedCursors = new Set(base.processed_cursors);
  const sessionIds = new Set<string>();
  const clearedSessionIds = new Set<string>();
  for (const frame of frames) {
    const isSessionHistoryMutation =
      frame.eventName === 'session.cleared' ||
      frame.eventName === 'session.undo' ||
      frame.eventName === 'session.rewind';
    if (!isSessionHistoryMutation && frame.eventName !== 'message.deleted') {
      continue;
    }
    if (refusedKeys?.has(`${frame.eventName}\0${frame.cursor}`)) continue;
    const data = frame.data as
      | {
          entity_id?: unknown;
          entity_revision?: unknown;
          scope?: { session_id?: unknown };
          payload?: { session_id?: unknown; id?: unknown };
        }
      | null
      | undefined;
    const sid =
      (typeof data?.payload?.session_id === 'string' && data.payload.session_id) ||
      (typeof data?.scope?.session_id === 'string' && data.scope.session_id) ||
      (frame.eventName.startsWith('session.') &&
      typeof data?.payload?.id === 'string' &&
      data.payload.id.length > 0
        ? data.payload.id
        : frame.eventName.startsWith('session.') &&
            typeof data?.entity_id === 'string' &&
            data.entity_id.length > 0
          ? data.entity_id
          : '');
    if (!sid) continue;
    if (
      frame.cursor !== '' &&
      frame.cursor !== '0' &&
      (processedCursors.has(frame.cursor) || processedCursors.has(`${sid}\0${frame.cursor}`))
    ) {
      continue;
    }
    const entityId = typeof data?.entity_id === 'string' ? data.entity_id : undefined;
    const entityRevision =
      typeof data?.entity_revision === 'number' ? data.entity_revision : undefined;
    const framePos = parseTimelineCursor(frame.cursor, entityRevision);
    const reconciledFloor = base.reconciled_session_cursors?.[sid];
    const floorPos = isSessionHistoryMutation ? framePos : parseTimelineCursor(frame.cursor);
    if (reconciledFloor !== undefined && floorPos !== null && floorPos <= reconciledFloor) {
      continue;
    }
    if (
      !isSessionHistoryMutation &&
      entityId &&
      entityRevision !== undefined &&
      entityRevision <= (base.revisions[entityId] ?? -1)
    ) {
      continue;
    }
    const previousCleared = base.cleared_session_cursors?.[sid];
    if (
      isSessionHistoryMutation &&
      framePos !== null &&
      previousCleared !== undefined &&
      framePos <= previousCleared
    ) {
      continue;
    }
    if (frame.eventName === 'session.cleared') {
      clearedSessionIds.add(sid);
    }
    sessionIds.add(sid);
  }
  return { invalidatedSessionIds: [...sessionIds], clearedSessionIds };
}

export const useLiveStore = create<LiveStore>((set) => ({
  entities: unconnectedEntities(),
  frameGaps: [],
  streamOwners: 0,
  liveStreamSessionId: undefined,
  detachedTranscriptSessions: {},
  transcriptReconcileVersion: 0,
  sessionTranscriptReconcileVersions: {},
  // The first claim starts the stream at "Connecting" in the same write, so no reader
  // ever sees an open stream with a state that no attempt of its own produced.
  claimStream: () =>
    set((state) =>
      state.streamOwners === 0
        ? {
            streamOwners: 1,
            liveStreamSessionId: undefined,
            entities: { ...state.entities, stream: 'connecting' },
          }
        : { streamOwners: state.streamOwners + 1 },
    ),
  releaseStream: () =>
    set((state) => {
      const nextOwners = Math.max(0, state.streamOwners - 1);
      return nextOwners === 0
        ? { streamOwners: 0, liveStreamSessionId: undefined }
        : { streamOwners: nextOwners };
    }),
  setStreamState: (stream, sessionId) =>
    set((state) => ({
      entities: { ...state.entities, stream },
      liveStreamSessionId: stream === 'live' ? (sessionId ?? state.liveStreamSessionId) : undefined,
    })),
  setStreamError: (error) =>
    set((state) => ({
      entities: { ...state.entities, stream: 'gapped' },
      liveStreamSessionId: undefined,
      error,
    })),
  applyFrames: (frames) => {
    let refused: TransportGap[] = [];
    set((state) => {
      const detachedIds = Object.keys(state.detachedTranscriptSessions);
      const keptByDetached =
        detachedIds.length > 0
          ? new Map(
              detachedIds.map((sid) => [
                sid,
                new Set(
                  Object.values(state.entities.messages)
                    .filter((message) => message.session_id === sid)
                    .map((message) => message.id),
                ),
              ]),
            )
          : null;
      const { entities: reduced, gaps } = reduceFramesContained(state.entities, frames);
      const { invalidatedSessionIds, clearedSessionIds } = analyzeHistoryRemovals(
        state.entities,
        frames,
        gaps,
      );
      let entities = reduced;
      if (keptByDetached) {
        for (const [sid, keepIds] of keptByDetached) {
          if (clearedSessionIds.has(sid)) continue;
          entities = pruneSessionTranscriptWindow(entities, sid, keepIds);
        }
      }
      refused = gaps;
      let nextDetached: Record<string, true> | undefined;
      for (const sid of clearedSessionIds) {
        if (sid in state.detachedTranscriptSessions) {
          nextDetached ??= { ...state.detachedTranscriptSessions };
          delete nextDetached[sid];
        }
      }
      const nextVersions =
        invalidatedSessionIds.length > 0
          ? { ...state.sessionTranscriptReconcileVersions }
          : undefined;
      if (nextVersions) {
        for (const sid of invalidatedSessionIds) {
          nextVersions[sid] = (nextVersions[sid] ?? 0) + 1;
        }
      }
      return {
        entities,
        frameGaps: [...state.frameGaps, ...gaps].slice(-MAX_RETAINED_FRAME_GAPS),
        error: undefined,
        ...(nextDetached ? { detachedTranscriptSessions: nextDetached } : {}),
        ...(nextVersions ? { sessionTranscriptReconcileVersions: nextVersions } : {}),
      };
    });
    return refused;
  },
  replaceSnapshots: (snapshot) =>
    set((state) => ({
      entities: { ...state.entities, ...snapshot },
      error: undefined,
      ...(snapshot.messages !== undefined
        ? {
            detachedTranscriptSessions: {},
            transcriptReconcileVersion: state.transcriptReconcileVersion + 1,
            sessionTranscriptReconcileVersions: {},
          }
        : {}),
    })),
  mergeSnapshots: (snapshot, options) =>
    set((state) => ({
      ...mergedState(state, snapshot, false, options),
      ...(snapshot.messages !== undefined
        ? {
            transcriptReconcileVersion: state.transcriptReconcileVersion + 1,
            sessionTranscriptReconcileVersions: {},
          }
        : {}),
    })),
  addSnapshots: (snapshot) => set((state) => mergedState(state, snapshot, true)),
  reconcileSnapshots: (snapshot, options) =>
    set((state) => {
      const targetSessionId = options?.sessionId;
      const resetEpochSessionId =
        options?.resetTimelineEpoch && targetSessionId ? targetSessionId : undefined;
      const incomingFloor = targetSessionId
        ? (snapshot.reconciled_session_cursors?.[targetSessionId] ?? null)
        : null;
      const regressedWithoutEpochReset =
        !resetEpochSessionId &&
        targetSessionId !== undefined &&
        snapshot.messages !== undefined &&
        isRegressedTranscriptSnapshot(state.entities, targetSessionId, incomingFloor);
      if (regressedWithoutEpochReset) {
        const nextSessions =
          snapshot.sessions !== undefined
            ? reconcileSessionMap(state.entities.sessions, snapshot.sessions)
            : state.entities.sessions;
        return {
          entities: {
            ...state.entities,
            ...(snapshot.workspaces !== undefined ? { workspaces: snapshot.workspaces } : {}),
            sessions: nextSessions,
            infrastructure: Object.fromEntries(
              Object.entries(snapshot.infrastructure ?? state.entities.infrastructure).filter(
                ([, dependency]) => dependency.state === 'ready' || dependency.state === 'failed',
              ),
            ),
            a2ui_action_lifecycles: markNonTerminalA2uiLifecyclesUnknown(
              state.entities.a2ui_action_lifecycles,
            ),
          },
          error: undefined,
        };
      }
      const nextReconciledCursors = reconcileFloorCursors(
        state.entities.reconciled_session_cursors,
        snapshot.reconciled_session_cursors,
        resetEpochSessionId,
      );
      const nextClearedCursors = mergeClearedSessionCursors(
        state.entities.cleared_session_cursors,
        snapshot.cleared_session_cursors,
        resetEpochSessionId,
      );
      const nextDeletedCursors = reconcileDeletedMessageCursors(
        state.entities.deleted_message_cursors,
        snapshot.deleted_message_cursors,
        nextReconciledCursors,
        resetEpochSessionId,
      );
      const nextRollbackCursors = reconcileRollbackSessionCursors(
        state.entities.rollback_session_cursors,
        nextReconciledCursors,
        resetEpochSessionId,
      );
      const nextSessionCursors = reconcileStreamCursors(
        state.entities.session_cursors,
        snapshot.session_cursors,
        resetEpochSessionId,
      );
      const { snapshot: effectiveSnapshot, acceptedCursors } = resetEpochSessionId
        ? { snapshot, acceptedCursors: { ...snapshot.message_snapshot_cursors } }
        : filterStaleReconcileMessages(
            snapshot,
            nextClearedCursors,
            nextDeletedCursors,
            nextReconciledCursors,
          );
      const nextSessions =
        effectiveSnapshot.sessions !== undefined
          ? reconcileSessionMap(state.entities.sessions, effectiveSnapshot.sessions)
          : state.entities.sessions;
      const nextTasks =
        effectiveSnapshot.tasks !== undefined
          ? retainClearedLiveWorkOnReconcile(
              'tasks',
              state.entities.tasks,
              effectiveSnapshot.tasks,
              nextClearedCursors,
              nextSessions,
            )
          : state.entities.tasks;
      const nextSubagents =
        effectiveSnapshot.subagents !== undefined
          ? retainClearedLiveWorkOnReconcile(
              'subagents',
              state.entities.subagents,
              effectiveSnapshot.subagents,
              nextClearedCursors,
              nextSessions,
            )
          : state.entities.subagents;
      const nextTools =
        effectiveSnapshot.tools !== undefined
          ? retainClearedLiveWorkOnReconcile(
              'tools',
              state.entities.tools,
              effectiveSnapshot.tools,
              nextClearedCursors,
              nextSessions,
            )
          : state.entities.tools;
      const nextArtifacts =
        effectiveSnapshot.artifacts !== undefined
          ? reconcileSessionArtifacts(
              state.entities,
              effectiveSnapshot,
              targetSessionId,
              options?.partialArtifacts ?? false,
              nextClearedCursors,
              nextDeletedCursors,
              acceptedCursors,
            )
          : state.entities.artifacts;
      const nextRevisions =
        effectiveSnapshot.revisions !== undefined
          ? (() => {
              if (!targetSessionId) return effectiveSnapshot.revisions;
              const mergedRevisions: Record<string, number> = { ...effectiveSnapshot.revisions };
              for (const [id, artifact] of Object.entries(nextArtifacts)) {
                if (
                  artifact.session_id !== targetSessionId &&
                  !(id in mergedRevisions) &&
                  id in state.entities.revisions
                ) {
                  mergedRevisions[id] = state.entities.revisions[id]!;
                }
              }
              return mergedRevisions;
            })()
          : state.entities.revisions;
      const nextArtifactCursors = (() => {
        const existing = state.entities.artifact_cursors;
        if (!existing || Object.keys(existing).length === 0) return {};
        if (!targetSessionId) return {};
        const kept: Record<string, number> = {};
        for (const [id, cursor] of Object.entries(existing)) {
          const artifact = nextArtifacts[id];
          if (artifact && artifact.session_id !== targetSessionId) {
            kept[id] = cursor;
          }
        }
        return kept;
      })();
      const nextProcessedCursors = targetSessionId
        ? state.entities.processed_cursors.filter(
            (entry) => entry.includes('\0') && !entry.startsWith(`${targetSessionId}\0`),
          )
        : [];
      return {
        entities: {
          ...state.entities,
          ...effectiveSnapshot,
          sessions: nextSessions,
          tasks: nextTasks,
          subagents: nextSubagents,
          tools: nextTools,
          artifacts: nextArtifacts,
          revisions: nextRevisions,
          message_snapshot_cursors: reconcileMessageSnapshotCursors(
            state.entities.message_snapshot_cursors,
            acceptedCursors,
            targetSessionId,
          ),
          deleted_message_cursors: nextDeletedCursors,
          cleared_session_cursors: nextClearedCursors,
          rollback_session_cursors: nextRollbackCursors,
          artifact_cursors: nextArtifactCursors,
          reconciled_session_cursors: nextReconciledCursors,
          session_cursors: nextSessionCursors,
          // Drop transient connecting/retrying infrastructure spinners on reconnect so
          // an already-finished server whose ready event was missed during the gap never
          // stays stuck spinning; keep ready/failed state intact.
          infrastructure: Object.fromEntries(
            Object.entries(effectiveSnapshot.infrastructure ?? state.entities.infrastructure).filter(
              ([, dependency]) => dependency.state === 'ready' || dependency.state === 'failed',
            ),
          ),
          a2ui_action_lifecycles: markNonTerminalA2uiLifecyclesUnknown(
            state.entities.a2ui_action_lifecycles,
          ),
          cursor: effectiveSnapshot.cursor,
          processed_cursors: nextProcessedCursors,
        },
        error: undefined,
        ...(effectiveSnapshot.messages !== undefined
          ? {
              detachedTranscriptSessions: {},
              transcriptReconcileVersion: state.transcriptReconcileVersion + 1,
              sessionTranscriptReconcileVersions: {},
            }
          : {}),
      };
    }),
  clearSessionModelReferences: () =>
    set((state) => ({
      entities: {
        ...state.entities,
        sessions: withoutEntitySessionModelReferences(state.entities.sessions),
      },
    })),
  hydrateVariantRuns: (runs) =>
    set((state) => ({
      entities: {
        ...state.entities,
        variant_runs: mergeVariantRuns(state.entities.variant_runs, runs),
      },
    })),
  setTranscriptWindowDetached: (sessionId, detached) =>
    set((state) => {
      const currently = Boolean(state.detachedTranscriptSessions[sessionId]);
      if (currently === detached) return state;
      const next = { ...state.detachedTranscriptSessions };
      if (detached) next[sessionId] = true;
      else delete next[sessionId];
      return { detachedTranscriptSessions: next };
    }),
  pruneSessionTranscript: (sessionId, keepMessageIds) =>
    set((state) => {
      const next = pruneSessionTranscriptWindow(state.entities, sessionId, keepMessageIds);
      return next === state.entities ? state : { entities: next };
    }),
  removeSessionMessages: (sessionId, messageIds) =>
    set((state) => {
      if (messageIds.length === 0) return state;
      const next = removeSessionMessagesFromState(state.entities, sessionId, messageIds);
      const nextVersions = {
        ...state.sessionTranscriptReconcileVersions,
        [sessionId]: (state.sessionTranscriptReconcileVersions[sessionId] ?? 0) + 1,
      };
      return next === state.entities
        ? { sessionTranscriptReconcileVersions: nextVersions }
        : { entities: next, sessionTranscriptReconcileVersions: nextVersions };
    }),
  clearSessionArtifacts: (sessionId) =>
    set((state) => {
      if (!sessionId) return state;
      let changed = false;
      const nextArtifacts: EntityState['artifacts'] = {};
      const removedIds = new Set<string>();
      for (const [id, artifact] of Object.entries(state.entities.artifacts)) {
        if (artifact.session_id === sessionId) {
          removedIds.add(id);
          changed = true;
        } else {
          nextArtifacts[id] = artifact;
        }
      }
      if (!changed) return state;
      const nextRevisions = { ...state.entities.revisions };
      const nextArtifactCursors = { ...state.entities.artifact_cursors };
      for (const id of removedIds) {
        delete nextRevisions[id];
        delete nextArtifactCursors[id];
      }
      return {
        entities: {
          ...state.entities,
          artifacts: nextArtifacts,
          revisions: nextRevisions,
          artifact_cursors: nextArtifactCursors,
        },
      };
    }),
  dropSessionData: (sessionId) =>
    set((state) => {
      const nextDetached = { ...state.detachedTranscriptSessions };
      delete nextDetached[sessionId];
      return {
        entities: withoutSessionData(state.entities, sessionId),
        detachedTranscriptSessions: nextDetached,
        sessionTranscriptReconcileVersions: {
          ...state.sessionTranscriptReconcileVersions,
          [sessionId]: (state.sessionTranscriptReconcileVersions[sessionId] ?? 0) + 1,
        },
      };
    }),
  reset: () =>
    set((state) => ({
      entities: unconnectedEntities(),
      liveStreamSessionId: undefined,
      frameGaps: [],
      error: undefined,
      detachedTranscriptSessions: {},
      transcriptReconcileVersion: state.transcriptReconcileVersion + 1,
      sessionTranscriptReconcileVersions: {},
    })),
}));
