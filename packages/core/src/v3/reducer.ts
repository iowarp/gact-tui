import type { EntityState, Message, MessageBlock, Session, TransportGap } from './domain.js';
import type { UsageSnapshot } from './usage-domain.js';
import type { EventEnvelope } from './schemas.js';
import { mergeToolInvocation, taskUpdateSchema } from './tool-execution.js';
import {
  artifactProducerString,
  parseTimelineCursor,
  pruneSessionTranscriptWindow,
  removeSessionMessagesFromState,
  sessionMessageCursorKey,
} from './session-pruning.js';
import { compareIsoTimestamps } from './timestamps.js';
import {
  a2uiActionLifecycleSchema,
  a2uiSurfaceSchema,
  approvalRequestSchema,
  artifactSchema,
  decodeEventEnvelope,
  infrastructureDependencySchema,
  messageBlockSchema,
  messageCompletionSchema,
  messageSchema,
  runSchema,
  sessionSchema,
  subagentSchema,
  taskSchema,
  toolInvocationSchema,
  toolPresentationDeltaSchema,
  workspaceSchema,
  userQuestionSchema,
} from './schemas.js';
import { toolInputDeltaSchema, writeToolInput } from './tool-writing.js';
import type { TransportFrame } from './transport.js';
import {
  reduceCompactionCompleted,
  reduceCompactionFailed,
  reduceCompactionStarted,
  settleCompactions,
} from './compaction-reducer.js';
import {
  appendVariantDelta,
  recordVariantActivity,
  selectVariant,
  closeVariant,
  upsertVariantTry,
} from './variant-reducer.js';
import {
  variantSelectedSchema,
  variantClosedSchema,
  variantSemanticEventSchema,
  variantTryDeltaSchema,
  variantTryUpsertSchema,
} from './variant-schemas.js';

const MAX_CURSOR_HISTORY = 2_048;
const MAX_GAP_HISTORY = 100;

export function createEntityState(): EntityState {
  return {
    stream: 'offline',
    workspaces: {},
    sessions: {},
    runs: {},
    messages: {},
    tools: {},
    approvals: {},
    questions: {},
    tasks: {},
    subagents: {},
    artifacts: {},
    providers: {},
    usage: {},
    context: {},
    surfaces: {},
    a2ui_action_lifecycles: {},
    infrastructure: {},
    compactions: {},
    variant_runs: {},
    active_turns: {},
    responded_turns: {},
    revisions: {},
    message_snapshot_cursors: {},
    deleted_message_cursors: {},
    cleared_session_cursors: {},
    rollback_session_cursors: {},
    artifact_cursors: {},
    reconciled_session_cursors: {},
    session_cursors: {},
    processed_cursors: [],
    gaps: [],
  };
}

const NON_RUNNING_SESSION_STATUSES = new Set([
  'idle',
  'waiting_user',
  'waiting_permission',
  'input_required',
  'awaiting_input',
  'yielded',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'stopped',
]);

function settleSessionInfrastructure(
  infrastructure: EntityState['infrastructure'],
  sessionId: string,
): EntityState['infrastructure'] {
  return Object.fromEntries(
    Object.entries(infrastructure)
      .filter(
        ([, dependency]) =>
          dependency.session_id !== sessionId ||
          dependency.state === 'failed' ||
          dependency.state === 'ready',
      )
      .map(([id, dependency]) => [
        id,
        dependency.session_id === sessionId
          ? { ...dependency, observed_active: false }
          : dependency,
      ]),
  );
}

function upsertSessionSnapshot(
  base: EntityState,
  revisions: EntityState['revisions'],
  session: Session,
): EntityState {
  // A delayed session.upserted/session.updated frame from before a REST-driven
  // mutation (such as interrupted-rewind recovery) must not roll back a newer
  // session snapshot already held in the store. Keep stream cursor and revision
  // bookkeeping advancing while ignoring the older payload.
  const existing = base.sessions[session.id];
  const updatedAtOrder =
    existing && typeof session.updated_at === 'string' && typeof existing.updated_at === 'string'
      ? compareIsoTimestamps(session.updated_at, existing.updated_at)
      : null;
  if (updatedAtOrder !== null && updatedAtOrder < 0) {
    return { ...base, revisions };
  }
  // The session snapshot carries the server's own cumulative rollup --
  // absent entirely until the session has exchanged a message, matching
  // this reducer's other "not populated yet" fields. Sync it in as the
  // authoritative baseline; message.completed then keeps it live.
  const usage: Record<string, UsageSnapshot> =
    session.tokens_input === undefined && session.tokens_output === undefined
      ? base.usage
      : {
          ...base.usage,
          [session.id]: {
            session_id: session.id,
            input_tokens: session.tokens_input ?? 0,
            output_tokens: session.tokens_output ?? 0,
            cost_usd: session.cost_usd ?? undefined,
          },
        };
  if (NON_RUNNING_SESSION_STATUSES.has(session.state)) {
    return {
      ...base,
      revisions,
      sessions: { ...base.sessions, [session.id]: session },
      usage,
      active_turns: Object.fromEntries(
        Object.entries(base.active_turns).filter(([id]) => id !== session.id),
      ),
      responded_turns: Object.fromEntries(
        Object.entries(base.responded_turns).filter(([id]) => id !== session.id),
      ),
      infrastructure: settleSessionInfrastructure(base.infrastructure, session.id),
    };
  }
  return { ...base, revisions, sessions: { ...base.sessions, [session.id]: session }, usage };
}

/**
 * Records a frame that named an entity the store does not hold, rather than
 * dropping it silently. The revision is deliberately not banked: the frame
 * applied nothing, so a redelivery must still be allowed to apply.
 */
function recordMissingEntity(
  base: EntityState,
  frame: TransportFrame,
  envelope: EventEnvelope,
  reason: string,
): EntityState {
  const gap: TransportGap = {
    cursor: frame.cursor,
    event_name: envelope.type,
    entity_id: envelope.entity_id,
    code: 'entity_not_resident',
    reason,
    received_at: frame.receivedAt,
  };
  return { ...base, gaps: [...base.gaps, gap].slice(-MAX_GAP_HISTORY) };
}

/**
 * SPEC §7.8 orders `entity_revision` per ENTITY. The key is therefore the
 * entity id alone: keying it by `(type, entity)` would give every event type a
 * private counter on the same entity, so a replayed `message.completed` at an
 * older revision would still land over the `message.upserted` that superseded
 * it. Entity ids are unique across families on the wire, so no fallback
 * discriminator is needed — a collision would be a backend defect, not a shape
 * this guard should paper over.
 */
function shouldApplyRevision(state: EntityState, entityId?: string, revision?: number): boolean {
  if (!entityId || revision === undefined) return true;
  return revision > (state.revisions[entityId] ?? -1);
}

function recordRevision(
  state: EntityState,
  entityId?: string,
  revision?: number,
): Record<string, number> {
  if (!entityId || revision === undefined) return state.revisions;
  return { ...state.revisions, [entityId]: revision };
}

function isMessageAliveAtOrAfter(
  state: EntityState,
  sessionId: string,
  messageId: string,
  framePos: number | null,
): boolean {
  if (framePos === null) return false;
  const aliveCursor =
    state.message_snapshot_cursors?.[sessionMessageCursorKey(sessionId, messageId)];
  return aliveCursor !== undefined && framePos <= aliveCursor;
}

function isStaleClearedSessionFrame(
  state: EntityState,
  sessionId: string | undefined,
  framePos: number | null,
): boolean {
  if (!sessionId || framePos === null) return false;
  const clearedCursor = state.cleared_session_cursors?.[sessionId];
  return clearedCursor !== undefined && framePos <= clearedCursor;
}

function isStaleClearedSessionMetadataFrame(
  state: EntityState,
  sessionId: string | undefined,
  cursor: string | undefined,
  entityRevision: number | undefined,
): boolean {
  if (!sessionId) return false;
  const clearedCursor = state.cleared_session_cursors?.[sessionId];
  if (clearedCursor === undefined) return false;
  const timelinePos = parseTimelineCursor(cursor);
  if (timelinePos !== null) return timelinePos <= clearedCursor;
  const revPos = parseTimelineCursor(undefined, entityRevision);
  return revPos !== null && revPos < clearedCursor;
}

function isStaleDeletedMessageFrame(
  state: EntityState,
  sessionId: string | undefined,
  messageId: string,
  framePos: number | null,
): boolean {
  if (!sessionId || framePos === null) return false;
  if (isStaleClearedSessionFrame(state, sessionId, framePos)) return true;
  const deletedCursor =
    state.deleted_message_cursors?.[sessionMessageCursorKey(sessionId, messageId)];
  return deletedCursor !== undefined && framePos <= deletedCursor;
}

function recordLiveMessageAliveCursor(
  state: EntityState,
  sessionId: string,
  messageId: string,
  timelinePos: number | null,
): Record<string, number> | undefined {
  if (timelinePos === null) return state.message_snapshot_cursors;
  const key = sessionMessageCursorKey(sessionId, messageId);
  const existing = state.message_snapshot_cursors;
  const previous = existing?.[key];
  if (previous !== undefined && previous >= timelinePos) return existing;
  return { ...existing, [key]: timelinePos };
}

function withoutDeletedMessageCursor(
  state: EntityState,
  sessionId: string,
  messageId: string,
): Record<string, number> | undefined {
  const existing = state.deleted_message_cursors;
  const key = sessionMessageCursorKey(sessionId, messageId);
  if (!existing || !(key in existing)) return existing;
  const next = { ...existing };
  delete next[key];
  return next;
}

function applyDeletedMessageIds(
  base: EntityState,
  sessionId: string,
  messageIds: readonly string[],
  framePos: number | null,
): EntityState {
  const eligible = messageIds.filter(
    (id) => id.length > 0 && !isMessageAliveAtOrAfter(base, sessionId, id, framePos),
  );
  if (eligible.length === 0) return base;
  const pruned = removeSessionMessagesFromState(base, sessionId, eligible, {
    rollbackCursor: framePos,
  });
  if (framePos === null) return pruned;
  const deletedCursors = { ...pruned.deleted_message_cursors };
  for (const id of eligible) {
    const key = sessionMessageCursorKey(sessionId, id);
    const previous = deletedCursors[key];
    if (previous === undefined || framePos > previous) {
      deletedCursors[key] = framePos;
    }
  }
  const previousRollback = pruned.rollback_session_cursors?.[sessionId];
  const rollbackCursors =
    previousRollback === undefined || framePos > previousRollback
      ? { ...pruned.rollback_session_cursors, [sessionId]: framePos }
      : pruned.rollback_session_cursors;
  return {
    ...pruned,
    deleted_message_cursors: deletedCursors,
    rollback_session_cursors: rollbackCursors,
  };
}

function applySessionCleared(
  base: EntityState,
  sessionId: string,
  framePos: number | null,
): EntityState {
  const previousCleared = base.cleared_session_cursors?.[sessionId];
  if (framePos !== null && previousCleared !== undefined && framePos <= previousCleared) {
    return base;
  }
  const keepIds = new Set<string>();
  const referencedByKept = new Set<string>();
  for (const message of Object.values(base.messages)) {
    if (
      message.session_id === sessionId &&
      isMessageAliveAtOrAfter(base, sessionId, message.id, framePos)
    ) {
      keepIds.add(message.id);
      for (const block of message.blocks) {
        for (const [field, fieldValue] of Object.entries(block)) {
          if (field.endsWith('_id') && typeof fieldValue === 'string') {
            referencedByKept.add(fieldValue);
          }
        }
      }
    }
  }
  // Clear removes pre-clear messages and settled owned entities (including
  // message-owned surfaces), while keeping independent live work (active
  // tasks/subagents/tools and their revisions) observable.
  let next = pruneSessionTranscriptWindow(base, sessionId, keepIds);

  // Clear wipes pre-clear session outputs (not just a page) while keeping
  // post-clear concurrent artifacts and unrelated sessions intact.
  const evictedArtifactIds = new Set<string>();
  const keptArtifacts: EntityState['artifacts'] = {};
  for (const [id, artifact] of Object.entries(next.artifacts)) {
    if (artifact.session_id !== sessionId || referencedByKept.has(id)) {
      keptArtifacts[id] = artifact;
      continue;
    }
    const artifactCursor = next.artifact_cursors?.[id];
    if (framePos !== null && artifactCursor !== undefined && artifactCursor > framePos) {
      keptArtifacts[id] = artifact;
      continue;
    }
    evictedArtifactIds.add(id);
  }
  if (evictedArtifactIds.size > 0) {
    const nextRevisions = Object.fromEntries(
      Object.entries(next.revisions).filter(([id]) => !evictedArtifactIds.has(id)),
    );
    const nextArtifactCursors = next.artifact_cursors
      ? Object.fromEntries(
          Object.entries(next.artifact_cursors).filter(([id]) => !evictedArtifactIds.has(id)),
        )
      : undefined;
    next = {
      ...next,
      artifacts: keptArtifacts,
      revisions: nextRevisions,
      ...(nextArtifactCursors !== undefined ? { artifact_cursors: nextArtifactCursors } : {}),
    };
  }

  if (framePos === null) return next;
  return {
    ...next,
    cleared_session_cursors: {
      ...next.cleared_session_cursors,
      [sessionId]: framePos,
    },
  };
}

function appendDelta(message: Message, blockId: string, delta: string): Message {
  const blocks = message.blocks.map((block): MessageBlock => {
    if (block.id !== blockId || (block.type !== 'text' && block.type !== 'reasoning')) return block;
    return { ...block, text: block.text + delta, streaming: true };
  });
  return { ...withoutCanvas(message), blocks };
}

/** A diffusion canvas is a live preview: any recorded content supersedes it. */
function withoutCanvas(message: Message): Message {
  if (message.canvas === undefined) return message;
  const { canvas: _canvas, ...rest } = message;
  return rest;
}

function upsertBlock(message: Message, block: MessageBlock): Message {
  message = withoutCanvas(message);
  const index = message.blocks.findIndex((candidate) =>
    block.type === 'tool' && candidate.type === 'tool'
      ? candidate.tool_id === block.tool_id
      : candidate.id === block.id,
  );
  if (index < 0) {
    if (block.sequence !== undefined) {
      const insertAt = message.blocks.findIndex(
        (candidate) => candidate.sequence !== undefined && candidate.sequence > block.sequence!,
      );
      if (insertAt >= 0) {
        const blocks = [...message.blocks];
        blocks.splice(insertAt, 0, block);
        return { ...message, blocks };
      }
    }
    return { ...message, blocks: [...message.blocks, block] };
  }
  // REST keeps the first block for a tool invocation. Its result updates the
  // tool entity, not this transcript identity/sequence: steering receipts and
  // text references can already be anchored to the original call block.
  // A block of a call that was only being written has no sequence yet.
  const known = message.blocks[index]!;
  const placed = known.sequence !== undefined || block.sequence === undefined;
  if (block.type === 'tool' && known.type === 'tool' && placed) return message;
  const blocks = [...message.blocks];
  blocks[index] = block;
  return { ...message, blocks };
}

function markRespondedTurn(
  state: EntityState,
  message: Message,
  block: MessageBlock,
): Record<string, string> {
  if (message.role !== 'assistant' || (block.type !== 'text' && block.type !== 'reasoning')) {
    return state.responded_turns;
  }
  const turnId = state.active_turns[message.session_id];
  return turnId
    ? { ...state.responded_turns, [message.session_id]: turnId }
    : state.responded_turns;
}

function ensureLiveMessage(
  base: EntityState,
  envelope: EventEnvelope,
  messageId: string,
): Message | undefined {
  const existing = base.messages[messageId];
  if (existing) return existing;
  const sessionId = envelope.scope.session_id;
  if (!sessionId) return undefined;
  return {
    id: messageId,
    session_id: sessionId,
    run_id: envelope.scope.run_id,
    role: 'assistant',
    blocks: [],
    created_at: envelope.occurred_at,
  };
}

function upsertCompletedReasoning(message: Message, blockId: string, value: unknown): Message {
  const block = messageBlockSchema.parse(value);
  if (block.id !== blockId || block.type !== 'reasoning')
    throw new Error('Invalid completed reasoning identity');
  return upsertBlock(message, block);
}

function completeBlock(message: Message, blockId: string, text: string): Message {
  const blocks = message.blocks.map((block): MessageBlock => {
    if (block.id !== blockId || (block.type !== 'text' && block.type !== 'reasoning')) return block;
    return { ...block, text, streaming: false };
  });
  return { ...withoutCanvas(message), blocks };
}

/**
 * Add one turn's token/cost contribution onto a session's live usage rollup
 * (the single producer of `entities.usage` -- status-bar truth). `cost` is
 * `undefined` for a turn whose cost is unknown (no provider report, no
 * price-table match on the server); adding nothing there preserves whatever
 * the running total already knew instead of fabricating a $0 contribution.
 */
function addUsage(
  usage: Record<string, UsageSnapshot>,
  sessionId: string,
  input: number,
  output: number,
  cost: number | undefined,
): Record<string, UsageSnapshot> {
  const existing = usage[sessionId];
  return {
    ...usage,
    [sessionId]: {
      session_id: sessionId,
      input_tokens: (existing?.input_tokens ?? 0) + input,
      output_tokens: (existing?.output_tokens ?? 0) + output,
      cost_usd: cost === undefined ? existing?.cost_usd : (existing?.cost_usd ?? 0) + cost,
    },
  };
}

function advanceTimelineCursor(current: string | undefined, incoming: string): string {
  const currentPos = parseTimelineCursor(current);
  const incomingPos = parseTimelineCursor(incoming);
  if (currentPos !== null && incomingPos !== null) {
    return incomingPos >= currentPos ? incoming : (current as string);
  }
  return incoming;
}

function frameSessionId(envelope: EventEnvelope): string | undefined {
  if (typeof envelope.scope.session_id === 'string' && envelope.scope.session_id.length > 0) {
    return envelope.scope.session_id;
  }
  const payload = envelope.payload;
  if (payload && typeof payload === 'object') {
    if (
      'session_id' in payload &&
      typeof payload.session_id === 'string' &&
      payload.session_id.length > 0
    ) {
      return payload.session_id;
    }
    if (
      envelope.type.startsWith('session.') &&
      'id' in payload &&
      typeof payload.id === 'string' &&
      payload.id.length > 0
    ) {
      return payload.id;
    }
  }
  if (
    envelope.type.startsWith('session.') &&
    typeof envelope.entity_id === 'string' &&
    envelope.entity_id.length > 0
  ) {
    return envelope.entity_id;
  }
  return undefined;
}

function isSessionHistoryMutationEvent(type: EventEnvelope['type']): boolean {
  return type === 'session.cleared' || type === 'session.undo' || type === 'session.rewind';
}

export function reduceTransportFrame(state: EntityState, frame: TransportFrame): EntityState {
  const envelope = decodeEventEnvelope(frame.data);
  const timelineCursor = frame.cursor !== '' && frame.cursor !== '0';
  const sessionIdForCursor = frameSessionId(envelope);
  const cursorKey =
    sessionIdForCursor !== undefined ? `${sessionIdForCursor}\0${frame.cursor}` : frame.cursor;
  if (timelineCursor && state.processed_cursors.includes(cursorKey)) return state;

  const cursors = timelineCursor
    ? [...state.processed_cursors, cursorKey].slice(-MAX_CURSOR_HISTORY)
    : state.processed_cursors;
  const sessionCursors =
    timelineCursor && sessionIdForCursor !== undefined
      ? {
          ...state.session_cursors,
          [sessionIdForCursor]:
            advanceTimelineCursor(state.session_cursors?.[sessionIdForCursor], frame.cursor) ??
            frame.cursor,
        }
      : state.session_cursors;
  const base: EntityState = {
    ...state,
    cursor: timelineCursor ? advanceTimelineCursor(state.cursor, frame.cursor) : state.cursor,
    ...(sessionCursors !== undefined ? { session_cursors: sessionCursors } : {}),
    processed_cursors: cursors,
  };
  if (envelope.type === 'stream.gap') {
    // Control frame: never gated by entity revision (wire entity_revision is 0)
    // and never banks a revision, so repeated gaps or gaps after earlier session
    // updates always transition to 'gapped' and increment the gap counter.
    return { ...base, stream: 'gapped', streamGaps: (base.streamGaps ?? 0) + 1 };
  }
  if (envelope.type === 'stream.live') {
    // Preserve 'gapped' until the authoritative reconcile settles.
    return { ...base, stream: base.stream === 'gapped' ? 'gapped' : 'live' };
  }
  const sessionIdForFloor = frameSessionId(envelope);
  const reconciledFloor =
    sessionIdForFloor !== undefined
      ? base.reconciled_session_cursors?.[sessionIdForFloor]
      : undefined;
  const frameTimelinePos = parseTimelineCursor(frame.cursor);
  const sessionHistoryMutation = isSessionHistoryMutationEvent(envelope.type);
  const floorPos = sessionHistoryMutation
    ? parseTimelineCursor(frame.cursor, envelope.entity_revision)
    : frameTimelinePos;
  if (reconciledFloor !== undefined && floorPos !== null && floorPos <= reconciledFloor) {
    return base;
  }
  // Session history mutations (`session.cleared`/`session.undo`/`session.rewind`)
  // operate on transcript history, not session metadata. A `session.upserted`
  // preamble sent before replay banks `revisions[sid] = latest_event_id`, which
  // is not a transcript reconcile and must neither reject replayed mutations nor
  // be rolled back by them.
  if (
    !sessionHistoryMutation &&
    !shouldApplyRevision(base, envelope.entity_id, envelope.entity_revision)
  ) {
    return base;
  }

  const revisions = sessionHistoryMutation
    ? base.revisions
    : recordRevision(base, envelope.entity_id, envelope.entity_revision);

  switch (envelope.type) {
    case 'workspace.upserted': {
      const workspace = workspaceSchema.parse(envelope.payload);
      return { ...base, revisions, workspaces: { ...base.workspaces, [workspace.id]: workspace } };
    }
    case 'message.upserted': {
      const message = messageSchema.parse(envelope.payload);
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (isStaleDeletedMessageFrame(base, message.session_id, message.id, framePos)) {
        return base;
      }
      return {
        ...base,
        revisions,
        message_snapshot_cursors: recordLiveMessageAliveCursor(
          base,
          message.session_id,
          message.id,
          frameTimelinePos,
        ),
        deleted_message_cursors: withoutDeletedMessageCursor(base, message.session_id, message.id),
        messages: { ...base.messages, [message.id]: message },
        compactions: settleCompactions(base.compactions, message),
      };
    }
    case 'message.deleted': {
      const payload = (envelope.payload ?? {}) as {
        id?: unknown;
        message_id?: unknown;
        session_id?: unknown;
      };
      const messageId =
        (typeof payload.message_id === 'string' && payload.message_id) ||
        (typeof payload.id === 'string' && payload.id) ||
        (typeof envelope.entity_id === 'string' ? envelope.entity_id : '');
      const sessionId =
        (typeof payload.session_id === 'string' && payload.session_id) ||
        (envelope.scope.session_id ?? '');
      if (!messageId || !sessionId) return base;
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      return applyDeletedMessageIds(base, sessionId, [messageId], framePos);
    }
    case 'session.undo':
    case 'session.rewind': {
      const payload = (envelope.payload ?? {}) as {
        id?: unknown;
        session_id?: unknown;
        deleted_message_ids?: unknown;
      };
      const sessionId =
        (typeof payload.session_id === 'string' && payload.session_id) ||
        (typeof payload.id === 'string' && payload.id) ||
        envelope.scope.session_id ||
        envelope.entity_id ||
        '';
      if (!sessionId) return base;
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (isStaleClearedSessionFrame(base, sessionId, framePos)) {
        return base;
      }
      const deletedIds = Array.isArray(payload.deleted_message_ids)
        ? payload.deleted_message_ids.filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          )
        : [];
      return applyDeletedMessageIds(base, sessionId, deletedIds, framePos);
    }
    case 'session.cleared': {
      const payload = (envelope.payload ?? {}) as {
        id?: unknown;
        session_id?: unknown;
      };
      const sessionId =
        (typeof payload.session_id === 'string' && payload.session_id) ||
        (typeof payload.id === 'string' && payload.id) ||
        envelope.scope.session_id ||
        envelope.entity_id ||
        '';
      if (!sessionId) return base;
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      return applySessionCleared(base, sessionId, framePos);
    }
    case 'session.upserted': {
      const session = sessionSchema.parse(envelope.payload);
      if (
        isStaleClearedSessionMetadataFrame(base, session.id, frame.cursor, envelope.entity_revision)
      ) {
        return base;
      }
      return upsertSessionSnapshot(base, revisions, session);
    }
    case 'session.updated': {
      // `session.updated` carries either a full Session snapshot (e.g. fast
      // auto-title updates) or a lightweight metadata notice (e.g. plugin_updated).
      const parsed = sessionSchema.safeParse(envelope.payload);
      if (!parsed.success) return { ...base, revisions };
      if (
        isStaleClearedSessionMetadataFrame(
          base,
          parsed.data.id,
          frame.cursor,
          envelope.entity_revision,
        )
      ) {
        return base;
      }
      return upsertSessionSnapshot(base, revisions, parsed.data);
    }
    case 'message.block.upserted': {
      const payload = envelope.payload as {
        message_id?: unknown;
        block?: unknown;
        subagent?: unknown;
      };
      if (typeof payload.message_id !== 'string') throw new Error('Invalid message block owner');
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(payload.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, payload.message_id, framePos))
      ) {
        return base;
      }
      const message = ensureLiveMessage(base, envelope, payload.message_id);
      if (!message) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Message ${payload.message_id} is not resident for its block`,
        );
      }
      const block = messageBlockSchema.parse(payload.block);
      const subagent =
        payload.subagent === undefined ? undefined : subagentSchema.parse(payload.subagent);
      if (
        subagent &&
        (block.type !== 'subagent' ||
          block.subagent_id !== subagent.id ||
          subagent.session_id !== message.session_id)
      )
        throw new Error('Invalid handoff entity owner');
      const upserted = upsertBlock(message, block);
      return {
        ...base,
        revisions,
        responded_turns: markRespondedTurn(base, message, block),
        messages: { ...base.messages, [message.id]: upserted },
        compactions: settleCompactions(base.compactions, upserted),
        subagents: subagent
          ? { ...base.subagents, [subagent.id]: { ...base.subagents[subagent.id], ...subagent } }
          : base.subagents,
      };
    }
    case 'message.block.delta': {
      const payload = envelope.payload as {
        message_id?: unknown;
        block_id?: unknown;
        delta?: unknown;
      };
      if (
        typeof payload.message_id !== 'string' ||
        typeof payload.block_id !== 'string' ||
        typeof payload.delta !== 'string'
      ) {
        throw new Error('Invalid message.block.delta payload');
      }
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(payload.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, payload.message_id, framePos))
      ) {
        return base;
      }
      const message = ensureLiveMessage(base, envelope, payload.message_id);
      if (!message) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Message ${payload.message_id} is not resident for its block delta`,
        );
      }
      const block = message.blocks.find((candidate) => candidate.id === payload.block_id);
      return {
        ...base,
        revisions,
        responded_turns: block ? markRespondedTurn(base, message, block) : base.responded_turns,
        messages: {
          ...base.messages,
          [message.id]: appendDelta(message, payload.block_id, payload.delta),
        },
      };
    }
    case 'message.block.completed': {
      const payload = envelope.payload as {
        message_id?: unknown;
        block_id?: unknown;
        text?: unknown;
        block?: unknown;
      };
      if (
        typeof payload.message_id !== 'string' ||
        typeof payload.block_id !== 'string' ||
        typeof payload.text !== 'string'
      ) {
        throw new Error('Invalid message.block.completed payload');
      }
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(payload.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, payload.message_id, framePos))
      ) {
        return base;
      }
      const message = ensureLiveMessage(base, envelope, payload.message_id);
      if (!message) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Message ${payload.message_id} is not resident for its completed block`,
        );
      }
      return {
        ...base,
        revisions,
        messages: {
          ...base.messages,
          [message.id]: completeBlock(
            payload.block === undefined
              ? message
              : upsertCompletedReasoning(message, payload.block_id, payload.block),
            payload.block_id,
            payload.text,
          ),
        },
      };
    }
    case 'message.canvas': {
      const payload = envelope.payload as {
        message_id?: unknown;
        step?: unknown;
        shape?: unknown;
        text?: unknown;
      };
      // An older server sends no shape: its frames are diffusion steps.
      const shape = payload.shape ?? 'snapshot';
      if (
        typeof payload.message_id !== 'string' ||
        typeof payload.text !== 'string' ||
        typeof payload.step !== 'number' ||
        (shape !== 'snapshot' && shape !== 'append')
      ) {
        throw new Error('Invalid message.canvas payload');
      }
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(payload.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, payload.message_id, framePos))
      ) {
        return base;
      }
      const message = ensureLiveMessage(base, envelope, payload.message_id);
      if (!message) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Message ${payload.message_id} is not resident for its canvas`,
        );
      }
      // A settled message shows its recorded text; a late preview is stale.
      if (message.completed_at) return { ...base, revisions };
      return {
        ...base,
        revisions,
        messages: {
          ...base.messages,
          [message.id]: {
            ...message,
            canvas: { text: payload.text, step: payload.step, shape },
          },
        },
      };
    }
    case 'message.completed': {
      const payload = messageCompletionSchema.parse(envelope.payload);
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(payload.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, payload.message_id, framePos))
      ) {
        return base;
      }
      const message = ensureLiveMessage(base, envelope, payload.message_id);
      if (!message) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Message ${payload.message_id} is not resident for its completion`,
        );
      }
      const interrupted = ['cancelled', 'interrupted', 'error'].includes(payload.stop_reason ?? '');
      const tools = { ...base.tools };
      if (interrupted) {
        for (const block of message.blocks) {
          if (block.type !== 'tool') continue;
          const tool = tools[block.tool_id];
          if (!tool || !['pending', 'running'].includes(tool.state)) continue;
          tools[tool.id] = {
            ...tool,
            state: payload.stop_reason === 'cancelled' ? 'cancelled' : 'failed',
            error: 'Turn interrupted before a result was recorded; accepted tasks may continue.',
          };
        }
      }
      return {
        ...base,
        revisions,
        tools,
        // payload.cost_usd is already null-collapsed-to-undefined by
        // messageCompletionSchema -- "unknown" and "not reported" both mean
        // "add nothing", never a fabricated $0 (see addUsage).
        usage: payload.tokens
          ? addUsage(
              base.usage,
              message.session_id,
              payload.tokens.input,
              payload.tokens.output,
              payload.cost_usd,
            )
          : base.usage,
        messages: {
          ...base.messages,
          [message.id]: {
            ...withoutCanvas(message),
            completed_at: payload.completed_at ?? envelope.occurred_at,
            usage: payload.tokens ?? message.usage,
            cost_usd: payload.cost_usd ?? message.cost_usd,
            stop_reason: payload.stop_reason ?? message.stop_reason,
            error_info: payload.error_info ?? message.error_info,
            metadata: payload.metadata
              ? { ...message.metadata, ...payload.metadata }
              : message.metadata,
            blocks: message.blocks.map((block) =>
              block.type === 'text' || block.type === 'reasoning'
                ? { ...block, streaming: false }
                : block,
            ),
          },
        },
      };
    }
    case 'tool.upserted': {
      const candidate = toolInvocationSchema.parse(envelope.payload);
      if (
        isStaleClearedSessionFrame(
          base,
          candidate.session_id,
          parseTimelineCursor(frame.cursor, envelope.entity_revision),
        )
      ) {
        return base;
      }
      const previous = base.tools[candidate.id];
      const tool = mergeToolInvocation(previous, candidate);
      return { ...base, revisions, tools: { ...base.tools, [tool.id]: tool } };
    }
    case 'task.updated': {
      taskUpdateSchema.parse(envelope.payload);
      return base;
    }
    case 'tool.input.delta': {
      const delta = toolInputDeltaSchema.parse(envelope.payload);
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (
        isStaleClearedSessionFrame(base, envelope.scope.session_id, framePos) ||
        (!(delta.message_id in base.messages) &&
          isStaleDeletedMessageFrame(base, envelope.scope.session_id, delta.message_id, framePos))
      ) {
        return base;
      }
      const previous = base.tools[delta.call_id];
      // The call has started, or its reply is over: what was written before that is history.
      if (previous && !previous.writing) return base;
      const message = ensureLiveMessage(base, envelope, delta.message_id);
      if (!message || message.completed_at) return base;
      if (delta.state === 'dropped') {
        const { [delta.call_id]: _dropped, ...tools } = base.tools;
        const blocks = message.blocks.filter(
          (block) => block.type !== 'tool' || block.tool_id !== delta.call_id,
        );
        return {
          ...base,
          revisions,
          tools,
          messages: { ...base.messages, [message.id]: { ...message, blocks } },
        };
      }
      const known = message.blocks.some(
        (block) => block.type === 'tool' && block.tool_id === delta.call_id,
      );
      const block = messageBlockSchema.parse({
        id: delta.block_id,
        type: 'tool',
        tool_id: delta.call_id,
        ...(delta.agent_id ? { agent_id: delta.agent_id } : {}),
      });
      return {
        ...base,
        revisions,
        tools: {
          ...base.tools,
          [delta.call_id]: writeToolInput(previous, delta, message.session_id),
        },
        messages: {
          ...base.messages,
          [message.id]: known ? message : upsertBlock(message, block),
        },
      };
    }
    case 'tool.presentation.delta': {
      const delta = toolPresentationDeltaSchema.parse(envelope.payload);
      const tool = base.tools[delta.call_id];
      if (!tool?.presentation || tool.state !== 'running') return base;
      const blocks = tool.presentation.blocks.map((block) => {
        if (block.id !== delta.block_id) return block;
        const body = block.text ?? '';
        const offset = block.stream_offset ?? Array.from(body).length;
        if (delta.offset !== offset) return block;
        return {
          ...block,
          text: body + delta.text,
          stream_offset: offset + Array.from(delta.text).length,
        };
      });
      return {
        ...base,
        revisions,
        tools: {
          ...base.tools,
          [tool.id]: { ...tool, presentation: { ...tool.presentation, blocks } },
        },
      };
    }
    case 'run.upserted': {
      const run = runSchema.parse(envelope.payload);
      return { ...base, revisions, runs: { ...base.runs, [run.id]: run } };
    }
    case 'approval.upserted': {
      const approval = approvalRequestSchema.parse(envelope.payload);
      return { ...base, revisions, approvals: { ...base.approvals, [approval.id]: approval } };
    }
    case 'approval.resolved': {
      const payload = envelope.payload as {
        id?: unknown;
        action?: unknown;
        status?: unknown;
        resolved_at?: unknown;
      };
      if (typeof payload.id !== 'string') throw new Error('Invalid resolved approval id');
      const approval = base.approvals[payload.id];
      if (!approval) {
        // Resolving an approval that is not resident (e.g. loaded only via REST pending
        // polling or resolved across a reconnect) is a benign no-op, not a stream gap.
        return base;
      }
      const status =
        payload.status === 'approved' ||
        payload.status === 'denied' ||
        payload.status === 'cancelled'
          ? payload.status
          : approval.status;
      const action =
        payload.action === 'allow' ||
        payload.action === 'deny' ||
        payload.action === 'allow_session' ||
        payload.action === 'allow_workspace' ||
        payload.action === 'allow_script'
          ? payload.action
          : approval.action;
      return {
        ...base,
        revisions,
        approvals: {
          ...base.approvals,
          [approval.id]: {
            ...approval,
            status,
            action,
            resolved_at:
              typeof payload.resolved_at === 'string' ? payload.resolved_at : envelope.occurred_at,
          },
        },
      };
    }
    case 'question.upserted': {
      const question = userQuestionSchema.parse(envelope.payload);
      return { ...base, revisions, questions: { ...base.questions, [question.id]: question } };
    }
    case 'variant.try.upserted': {
      const payload = variantTryUpsertSchema.parse(envelope.payload);
      return { ...base, revisions, variant_runs: upsertVariantTry(base.variant_runs, payload) };
    }
    case 'variant.try.delta': {
      const delta = variantTryDeltaSchema.parse(envelope.payload);
      const variantRuns = appendVariantDelta(base.variant_runs, delta);
      if (!variantRuns) {
        return recordMissingEntity(
          base,
          frame,
          envelope,
          `Variant try ${delta.id} is not resident for its delta`,
        );
      }
      return { ...base, revisions, variant_runs: variantRuns };
    }
    case 'variant.selected': {
      const selected = variantSelectedSchema.parse(envelope.payload);
      return { ...base, revisions, variant_runs: selectVariant(base.variant_runs, selected) };
    }
    case 'variant.closed': {
      const closed = variantClosedSchema.parse(envelope.payload);
      return { ...base, revisions, variant_runs: closeVariant(base.variant_runs, closed) };
    }
    case 'semantic.event': {
      // Only a variant try's own events are projected (into its tab); every
      // other semantic row applies nothing here and banks no revision.
      const event = variantSemanticEventSchema.safeParse(envelope.payload);
      const variantRuns = event.success
        ? recordVariantActivity(base.variant_runs, event.data)
        : undefined;
      return variantRuns ? { ...base, revisions, variant_runs: variantRuns } : base;
    }
    case 'task.upserted': {
      const task = taskSchema.parse(envelope.payload);
      if (
        isStaleClearedSessionFrame(
          base,
          task.session_id,
          parseTimelineCursor(frame.cursor, envelope.entity_revision),
        )
      ) {
        return base;
      }
      return { ...base, revisions, tasks: { ...base.tasks, [task.id]: task } };
    }
    case 'subagent.upserted': {
      const subagent = subagentSchema.parse(envelope.payload);
      if (
        isStaleClearedSessionFrame(
          base,
          subagent.session_id,
          parseTimelineCursor(frame.cursor, envelope.entity_revision),
        )
      ) {
        return base;
      }
      return { ...base, revisions, subagents: { ...base.subagents, [subagent.id]: subagent } };
    }
    case 'artifact.upserted': {
      const artifact = artifactSchema.parse(envelope.payload);
      const framePos = parseTimelineCursor(frame.cursor, envelope.entity_revision);
      if (isStaleClearedSessionFrame(base, artifact.session_id, framePos)) {
        return base;
      }
      const producerMessageId = artifactProducerString(artifact, 'message_id');
      if (
        producerMessageId !== undefined &&
        isStaleDeletedMessageFrame(base, artifact.session_id, producerMessageId, framePos)
      ) {
        return base;
      }
      const timelinePos = parseTimelineCursor(frame.cursor);
      const rollbackCursor = base.rollback_session_cursors?.[artifact.session_id];
      if (rollbackCursor !== undefined && timelinePos !== null && timelinePos <= rollbackCursor) {
        return base;
      }
      const nextArtifactCursors =
        timelinePos !== null
          ? { ...base.artifact_cursors, [artifact.id]: timelinePos }
          : base.artifact_cursors;
      return {
        ...base,
        revisions,
        ...(nextArtifactCursors !== base.artifact_cursors
          ? { artifact_cursors: nextArtifactCursors }
          : {}),
        artifacts: { ...base.artifacts, [artifact.id]: artifact },
      };
    }
    case 'turn.started': {
      const sessionId = envelope.scope.session_id;
      if (!sessionId) return base;
      const turnId = (envelope.payload as { turn_id?: unknown }).turn_id;
      return {
        ...base,
        active_turns:
          typeof turnId === 'string'
            ? { ...base.active_turns, [sessionId]: turnId }
            : base.active_turns,
        responded_turns: Object.fromEntries(
          Object.entries(base.responded_turns).filter(([id]) => id !== sessionId),
        ),
        infrastructure: Object.fromEntries(
          Object.entries(base.infrastructure)
            .filter(
              ([, dependency]) =>
                dependency.session_id !== sessionId || dependency.state === 'ready',
            )
            .map(([id, dependency]) => [
              id,
              dependency.session_id === sessionId
                ? { ...dependency, observed_active: false }
                : dependency,
            ]),
        ),
      };
    }
    case 'session.status_changed': {
      const sessionId = envelope.scope.session_id;
      const payload = envelope.payload as { status?: unknown; prev_status?: unknown };
      if (!sessionId) return base;
      if (typeof payload.status === 'string' && NON_RUNNING_SESSION_STATUSES.has(payload.status)) {
        return {
          ...base,
          active_turns: Object.fromEntries(
            Object.entries(base.active_turns).filter(([id]) => id !== sessionId),
          ),
          responded_turns: Object.fromEntries(
            Object.entries(base.responded_turns).filter(([id]) => id !== sessionId),
          ),
          infrastructure: settleSessionInfrastructure(base.infrastructure, sessionId),
        };
      }
      if (!(payload.status === 'running' && payload.prev_status === 'idle')) {
        return base;
      }
      return {
        ...base,
        active_turns: Object.fromEntries(
          Object.entries(base.active_turns).filter(([id]) => id !== sessionId),
        ),
        responded_turns: Object.fromEntries(
          Object.entries(base.responded_turns).filter(([id]) => id !== sessionId),
        ),
      };
    }
    case 'infrastructure.dependency.changed': {
      const dependency = infrastructureDependencySchema.parse(envelope.payload);
      const previous = base.infrastructure[dependency.id];
      // Once a server is already ready in this session, a speculative or replayed
      // connecting/retrying event must not regress it back to a connecting spinner.
      if (
        previous?.state === 'ready' &&
        (dependency.state === 'running' || dependency.state === 'retrying')
      ) {
        return { ...base, revisions };
      }
      const projected = {
        ...dependency,
        observed_active:
          previous?.observed_active ||
          dependency.state === 'running' ||
          dependency.state === 'retrying',
      };
      return {
        ...base,
        revisions,
        infrastructure: {
          ...base.infrastructure,
          [dependency.id]: projected,
        },
      };
    }
    case 'a2ui.surface.upserted': {
      const surface = a2uiSurfaceSchema.parse(envelope.payload);
      if (
        isStaleClearedSessionFrame(
          base,
          surface.session_id,
          parseTimelineCursor(frame.cursor, envelope.entity_revision),
        )
      ) {
        return base;
      }
      return { ...base, revisions, surfaces: { ...base.surfaces, [surface.id]: surface } };
    }
    case 'a2ui.surface.deleted': {
      const payload = envelope.payload as { surface_id?: unknown };
      if (typeof payload.surface_id !== 'string') throw new Error('Invalid deleted surface id');
      const surface = base.surfaces[payload.surface_id];
      if (!surface) {
        // Deleting a surface that is not resident is an idempotent no-op, not a stream gap.
        return base;
      }
      return {
        ...base,
        revisions,
        surfaces: {
          ...base.surfaces,
          [payload.surface_id]: { ...surface, state: 'deleted' },
        },
      };
    }
    case 'a2ui.action.received':
    case 'a2ui.action.delivered':
    case 'a2ui.action.consumed':
    case 'a2ui.action.failed':
    case 'a2ui.action.duplicate': {
      // The event NAME is the authoritative status (S5,
      // docs/design/a2ui-compat-campaign-2026-09.md); the payload only needs
      // to say which surface/action it is about. `occurred_at` falls back to
      // the frame's own receipt time when the dispatcher does not send one.
      // A lifecycle event is best-effort UI, never load-bearing state: a
      // payload the lenient schema still can't make sense of (missing
      // surface_id, or both action_name and action) is dropped like any
      // other frame this reducer does not model — no throw, no gap, no
      // banked revision.
      const payload = envelope.payload as Record<string, unknown>;
      const result = a2uiActionLifecycleSchema.safeParse({
        ...payload,
        status: envelope.type.slice('a2ui.action.'.length),
        occurred_at: payload.occurred_at ?? frame.receivedAt,
      });
      if (!result.success) return base;
      return {
        ...base,
        revisions,
        a2ui_action_lifecycles: {
          ...base.a2ui_action_lifecycles,
          [result.data.surface_id]: result.data,
        },
      };
    }
    case 'compaction.started':
      return {
        ...base,
        revisions,
        compactions: reduceCompactionStarted(base, envelope.payload, envelope.occurred_at),
      };
    case 'compaction.completed':
      return {
        ...base,
        revisions,
        compactions: reduceCompactionCompleted(base, envelope.payload, envelope.occurred_at),
      };
    case 'compaction.failed':
      return {
        ...base,
        revisions,
        compactions: reduceCompactionFailed(base, envelope.payload, envelope.occurred_at),
      };
    default:
      // The store projects nothing for this type, so the frame applied nothing
      // and must not bank a revision — same invariant `recordMissingEntity`
      // documents. Banking here would let a composer event this reducer does
      // not model shadow a later, genuinely applied frame for the same entity.
      return base;
  }
}
