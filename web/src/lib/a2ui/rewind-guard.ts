import type {
  A2UISurface,
  A2UISurfaceListSnapshot,
  ClioRepository,
  EntityState,
  Message,
  TranscriptSnapshot,
  TransportFrame,
} from '@clio/core/v3';
import { sessionMessageCursorKey, TransportError } from '@clio/core/v3';

const PRESERVED_A2UI_MESSAGE_ID_PREFIX = 'msg_a2ui_preserved_';
const ROLLBACK_PRESERVATION_OPERATIONS = new Set(['rewind', 'undo', 'message_delete']);

/**
 * Rewound/deleted A2UI parts are moved by the server's `preserve_a2ui()` onto a
 * synthetic carrier (`id="msg_a2ui_preserved_*"`,
 * `metadata.synthetic="a2ui_preservation" | "a2ui_preserved"`) for durable
 * audit viewing. Compaction-only preservation carriers (`preserved_by` outside
 * `rewind` / `undo` / `message_delete`) remain active and are NOT rewind
 * discards; when `scope === "active"` is returned by the server, any surviving
 * carrier is authoritative active state.
 */
export function isPreservedA2uiMessageId(messageId: string | undefined): boolean {
  return typeof messageId === 'string' && messageId.startsWith(PRESERVED_A2UI_MESSAGE_ID_PREFIX);
}

export function isPreservedA2uiMessage(
  message: Pick<Message, 'id' | 'metadata'> | undefined,
): boolean {
  if (!message) return false;
  const preservedBy = message.metadata?.preserved_by;
  if (typeof preservedBy === 'string' && !ROLLBACK_PRESERVATION_OPERATIONS.has(preservedBy)) {
    return false;
  }
  const synthetic = message.metadata?.synthetic;
  return (
    isPreservedA2uiMessageId(message.id) ||
    synthetic === 'a2ui_preservation' ||
    synthetic === 'a2ui_preserved'
  );
}

export interface A2uiSurfaceOwnership {
  activeMessageIds: Set<string>;
  activeSurfaceIds: Set<string>;
  preservedSurfaceIds: Set<string>;
  preservedPartIds: Set<string>;
}

/**
 * Classifies active vs preserved-carrier surface ownership from the FULL
 * session message list (BEFORE `isProjectionOnlyA2UIMessage` hides
 * `msg_a2ui_*` / `msg_a2ui_preserved_*` rows from the conversation list).
 *
 * On `clio-agent`, `preserve_a2ui()` deep-copies rewound parts into
 * `msg_a2ui_preserved_*` without altering `part.metadata["message_id"]`, so
 * `surface.message_id` on `/a2ui/surfaces` and `/messages` is `null`/`undefined`
 * for producer-tool surfaces or retains the original deleted message id — never
 * `msg_a2ui_preserved_*`. Inspecting carrier blocks is therefore required to
 * distinguish active surfaces from discarded audit records.
 */
export function collectA2uiSurfaceOwnership(
  messages: Iterable<Pick<Message, 'id' | 'session_id' | 'metadata' | 'blocks'>>,
  sessionId?: string,
): A2uiSurfaceOwnership {
  const activeMessageIds = new Set<string>();
  const activeSurfaceIds = new Set<string>();
  const preservedSurfaceIds = new Set<string>();
  const preservedPartIds = new Set<string>();

  for (const message of messages) {
    if (sessionId !== undefined && message.session_id !== sessionId) continue;
    if (isPreservedA2uiMessage(message)) {
      for (const block of message.blocks) {
        if (block.type !== 'a2ui') continue;
        preservedSurfaceIds.add(block.surface_id);
        preservedPartIds.add(block.id);
      }
      continue;
    }
    activeMessageIds.add(message.id);
    for (const block of message.blocks) {
      if (block.type !== 'a2ui') continue;
      activeSurfaceIds.add(block.surface_id);
    }
  }

  return {
    activeMessageIds,
    activeSurfaceIds,
    preservedSurfaceIds,
    preservedPartIds,
  };
}

export interface DiscardedSurfaceOptions {
  /** True when the full session transcript is loaded (`!next_cursor` / `!hasEarlier`). */
  completeTranscript?: boolean;
  deletedMessageCursors?: Readonly<Record<string, number>>;
}

/**
 * True when a surface is deleted, owned exclusively by a preserved rewind-audit
 * carrier (`msg_a2ui_preserved_*`), or references an original message id that
 * has been deleted from the active branch.
 */
export function isDiscardedOrPreservedA2uiSurface(
  surface: Pick<A2UISurface, 'id' | 'session_id' | 'state' | 'message_id' | 'part_id'>,
  ownership: A2uiSurfaceOwnership,
  options?: DiscardedSurfaceOptions,
): boolean {
  if (surface.state === 'deleted') return true;
  if (isPreservedA2uiMessageId(surface.message_id)) return true;
  if (ownership.activeSurfaceIds.has(surface.id)) return false;
  if (surface.message_id && ownership.activeMessageIds.has(surface.message_id)) return false;
  if (ownership.preservedSurfaceIds.has(surface.id)) return true;
  if (surface.part_id && ownership.preservedPartIds.has(surface.part_id)) return true;
  if (surface.message_id) {
    const deletedKey = sessionMessageCursorKey(surface.session_id, surface.message_id);
    if (options?.deletedMessageCursors && deletedKey in options.deletedMessageCursors) {
      return true;
    }
    if (options?.completeTranscript) {
      return true;
    }
  }
  return false;
}

export async function fetchActiveA2uiSurfacesSnapshot(
  repository: Pick<ClioRepository, 'surfacesSnapshot'>,
  sessionId: string,
  signal?: AbortSignal,
): Promise<A2UISurfaceListSnapshot | undefined> {
  try {
    return await repository.surfacesSnapshot(sessionId, signal, { scope: 'active' });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    if (
      error instanceof TransportError &&
      (error.status === 404 || error.status === 405 || error.status === 501)
    ) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Resolves the active-branch A2UI surface map from a transcript page and an
 * optional `/a2ui/surfaces?scope=active` snapshot:
 * - When `surfacesSnapshot?.scope === 'active'`, the server's session-wide
 *   active projection is authoritative (handles rolled-back same-ID surfaces
 *   before any new edit, paged-out older active surfaces, and paged-out
 *   ownerless rewound surfaces without page-local inference).
 * - When only `transcript` is available and `transcript.scope === 'active'`,
 *   uses the server's page-local active surfaces directly.
 * - Otherwise (older server ignoring `?scope=active`), falls back to the
 *   legacy ownership filter (`mergeReconciledA2uiSurfaces`).
 */
export function resolveActiveA2uiSurfaces(
  transcript: Pick<TranscriptSnapshot, 'messages' | 'surfaces' | 'next_cursor' | 'scope'>,
  surfacesSnapshot: A2UISurfaceListSnapshot | undefined,
  sessionId: string,
  deletedMessageCursors?: Readonly<Record<string, number>>,
): Record<string, A2UISurface> {
  if (surfacesSnapshot?.scope === 'active') {
    const active: Record<string, A2UISurface> = {};
    for (const surface of surfacesSnapshot.surfaces) {
      if (surface.session_id !== sessionId || surface.state === 'deleted') continue;
      active[surface.id] = surface;
    }
    return active;
  }
  if (surfacesSnapshot === undefined && transcript.scope === 'active') {
    const active: Record<string, A2UISurface> = {};
    for (const surface of transcript.surfaces) {
      if (surface.session_id !== sessionId || surface.state === 'deleted') continue;
      active[surface.id] = surface;
    }
    return active;
  }
  return mergeReconciledA2uiSurfaces(
    transcript,
    surfacesSnapshot?.surfaces ?? [],
    sessionId,
    deletedMessageCursors,
  );
}

/**
 * Attaches resolved active surfaces (and explicit `scope: 'active'` when
 * honored by either endpoint) onto a transcript snapshot for cache/reload
 * reuse so cached snapshots match what the live store hydrates.
 */
export function withResolvedActiveA2uiSurfaces(
  transcript: TranscriptSnapshot,
  surfacesSnapshot: A2UISurfaceListSnapshot | undefined,
  sessionId: string,
  deletedMessageCursors?: Readonly<Record<string, number>>,
): TranscriptSnapshot {
  const resolved = resolveActiveA2uiSurfaces(
    transcript,
    surfacesSnapshot,
    sessionId,
    deletedMessageCursors,
  );
  const activeScope = surfacesSnapshot?.scope === 'active' || transcript.scope === 'active';
  return {
    ...transcript,
    ...(activeScope ? { scope: 'active' as const } : {}),
    surfaces: Object.values(resolved),
  };
}

/**
 * Merges surfaces from a paged `/messages?before=...` response without
 * downgrading a newer or equal session-wide active surface already held in
 * state (e.g., an older page only folds parts inside that page, whereas the
 * store already holds the session-wide active projection or live updates).
 */
export function mergePagedA2uiSurfaces(
  existingSurfaces: Readonly<Record<string, A2UISurface>>,
  page: Pick<TranscriptSnapshot, 'messages' | 'surfaces' | 'next_cursor' | 'scope'>,
  sessionId: string,
  deletedMessageCursors?: Readonly<Record<string, number>>,
): Record<string, A2UISurface> {
  const pageSurfaces = resolveActiveA2uiSurfaces(page, undefined, sessionId, deletedMessageCursors);
  const next: Record<string, A2UISurface> = {};
  for (const [id, surface] of Object.entries(pageSurfaces)) {
    const current = existingSurfaces[id];
    if (
      current &&
      current.session_id === sessionId &&
      current.state !== 'deleted' &&
      current.revision >= surface.revision
    ) {
      continue;
    }
    next[id] = surface;
  }
  return next;
}

/**
 * Reconciles transcript surfaces with raw durable `GET /a2ui/surfaces` rows:
 * - Transcript surfaces always take precedence over raw durable rows for the
 *   same surface id.
 * - Preserved-only rewind carriers and rows referencing deleted original
 *   messages are excluded so durable audit snapshots never rehydrate as active
 *   surfaces or re-enter `a2uiClientDataModel`.
 */
export function mergeReconciledA2uiSurfaces(
  transcript: Pick<TranscriptSnapshot, 'messages' | 'surfaces' | 'next_cursor'>,
  durableSurfaces: readonly A2UISurface[],
  sessionId: string,
  deletedMessageCursors?: Readonly<Record<string, number>>,
): Record<string, A2UISurface> {
  const ownership = collectA2uiSurfaceOwnership(transcript.messages, sessionId);
  const options: DiscardedSurfaceOptions = {
    completeTranscript: !transcript.next_cursor,
    deletedMessageCursors,
  };
  const merged: Record<string, A2UISurface> = {};
  for (const surface of durableSurfaces) {
    if (surface.session_id !== sessionId) continue;
    if (isDiscardedOrPreservedA2uiSurface(surface, ownership, options)) continue;
    merged[surface.id] = surface;
  }
  for (const surface of transcript.surfaces) {
    if (surface.session_id !== sessionId) continue;
    if (isDiscardedOrPreservedA2uiSurface(surface, ownership, options)) {
      delete merged[surface.id];
      continue;
    }
    merged[surface.id] = surface;
  }
  return merged;
}

/**
 * True when an SSE frame represents a real conversation-history rollback or
 * clear that invalidates active A2UI client processors (`sendDataModel` state).
 * File-only restores (`mode: "files"`) emit no deletions (`deleted_message_ids: []`)
 * and keep active conversation A2UI state intact.
 */
export function frameResetsA2uiSession(frame: Pick<TransportFrame, 'eventName' | 'data'>): boolean {
  if (frame.eventName === 'session.cleared' || frame.eventName === 'message.deleted') {
    return true;
  }
  if (frame.eventName !== 'session.rewind' && frame.eventName !== 'session.undo') {
    return false;
  }
  const payload = (frame.data as { payload?: { deleted_message_ids?: unknown } } | null | undefined)
    ?.payload;
  if (Array.isArray(payload?.deleted_message_ids)) {
    return payload.deleted_message_ids.length > 0;
  }
  return true;
}

/**
 * Detects whether a reconnect/gap snapshot reflects a conversation rewind, undo,
 * or clear that happened while the stream was disconnected, without false
 * positives on normal forward progress, pagination, compaction-only
 * preservation carriers, or `mode: "files"` restores.
 */
export function didSessionRewindOnReconcile(
  previousEntities: Pick<EntityState, 'messages' | 'surfaces'>,
  nextMessages: Readonly<Record<string, Message>>,
  nextSurfaces: Readonly<Record<string, A2UISurface>>,
  sessionId: string,
  nextCompleteTranscript?: boolean,
  authoritativeActiveScope?: boolean,
): boolean {
  const isRollbackCarrier = (message: Message) =>
    !authoritativeActiveScope && isPreservedA2uiMessage(message);

  const prevActiveMessages: Message[] = [];
  for (const message of Object.values(previousEntities.messages)) {
    if (message.session_id === sessionId && !isRollbackCarrier(message)) {
      prevActiveMessages.push(message);
    }
  }

  const nextActiveMessageIds = new Set<string>();
  let nextWindowFloor: string | undefined;
  for (const message of Object.values(nextMessages)) {
    if (message.session_id !== sessionId) continue;
    if (isRollbackCarrier(message)) {
      // On legacy servers without `scope=active`, a newly created rollback
      // preserved carrier proves `preserve_a2ui()` ran during the gap.
      if (!previousEntities.messages[message.id]) return true;
      continue;
    }
    nextActiveMessageIds.add(message.id);
    if (nextWindowFloor === undefined || message.created_at < nextWindowFloor) {
      nextWindowFloor = message.created_at;
    }
  }

  // Signal A: active messages inside the latest page's time window vanished.
  if (prevActiveMessages.length > 0) {
    if (nextWindowFloor === undefined) return true;
    for (const prev of prevActiveMessages) {
      if (prev.created_at >= nextWindowFloor && !nextActiveMessageIds.has(prev.id)) {
        return true;
      }
    }
  }

  // Signal B: a previously active surface vanished, became preserved/deleted,
  // regressed in revision, or recreated with a new part_id.
  const prevOwnership = authoritativeActiveScope
    ? undefined
    : collectA2uiSurfaceOwnership(Object.values(previousEntities.messages), sessionId);
  const nextOwnership = authoritativeActiveScope
    ? undefined
    : collectA2uiSurfaceOwnership(Object.values(nextMessages), sessionId);
  for (const prevSurface of Object.values(previousEntities.surfaces)) {
    if (prevSurface.session_id !== sessionId) continue;
    if (
      authoritativeActiveScope
        ? prevSurface.state === 'deleted'
        : isDiscardedOrPreservedA2uiSurface(prevSurface, prevOwnership!)
    ) {
      continue;
    }
    const nextSurface = nextSurfaces[prevSurface.id];
    if (!nextSurface) return true;
    if (
      authoritativeActiveScope
        ? nextSurface.state === 'deleted'
        : isDiscardedOrPreservedA2uiSurface(nextSurface, nextOwnership!, {
            completeTranscript: nextCompleteTranscript,
          })
    ) {
      return true;
    }
    if (nextSurface.revision < prevSurface.revision) return true;
    if (
      nextSurface.revision === prevSurface.revision &&
      prevSurface.messages.length !== nextSurface.messages.length
    ) {
      return true;
    }
    if (
      prevSurface.part_id !== undefined &&
      nextSurface.part_id !== undefined &&
      prevSurface.part_id !== nextSurface.part_id
    ) {
      return true;
    }
  }

  return false;
}
