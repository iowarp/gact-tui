import type { A2UISurface, EntityState, Message, TransportFrame } from '@clio/core/v3';

const PRESERVED_A2UI_MESSAGE_ID_PREFIX = 'msg_a2ui_preserved_';

/**
 * Rewound A2UI parts are moved by the server's `preserve_a2ui()` onto a
 * synthetic system carrier (`id="msg_a2ui_preserved_*"`,
 * `metadata.synthetic="a2ui_preservation"`) for durable audit viewing. Those
 * records are NOT active-branch surfaces and must never register into
 * `a2uiClientDataModel` or accept live active-branch actions.
 */
export function isPreservedA2uiMessageId(messageId: string | undefined): boolean {
  return typeof messageId === 'string' && messageId.startsWith(PRESERVED_A2UI_MESSAGE_ID_PREFIX);
}

export function isPreservedA2uiMessage(
  message: Pick<Message, 'id' | 'metadata'> | undefined,
): boolean {
  if (!message) return false;
  return (
    isPreservedA2uiMessageId(message.id) ||
    message.metadata?.synthetic === 'a2ui_preservation'
  );
}

export function isPreservedA2uiSurface(
  surface: Pick<A2UISurface, 'message_id'>,
  messagesById?: Readonly<Record<string, Pick<Message, 'id' | 'metadata'>>>,
): boolean {
  if (isPreservedA2uiMessageId(surface.message_id)) return true;
  if (surface.message_id && messagesById) {
    return isPreservedA2uiMessage(messagesById[surface.message_id]);
  }
  return false;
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
 * positives on normal forward progress, pagination, or `mode: "files"` restores.
 */
export function didSessionRewindOnReconcile(
  previousEntities: Pick<EntityState, 'messages' | 'surfaces'>,
  nextMessages: Readonly<Record<string, Message>>,
  nextSurfaces: Readonly<Record<string, A2UISurface>>,
  sessionId: string,
): boolean {
  const prevActiveMessages: Message[] = [];
  for (const message of Object.values(previousEntities.messages)) {
    if (message.session_id === sessionId && !isPreservedA2uiMessage(message)) {
      prevActiveMessages.push(message);
    }
  }

  const nextActiveMessageIds = new Set<string>();
  let nextWindowFloor: string | undefined;
  for (const message of Object.values(nextMessages)) {
    if (message.session_id !== sessionId) continue;
    if (isPreservedA2uiMessage(message)) {
      // A newly created preserved carrier proves `preserve_a2ui()` ran during the gap.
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
  for (const prevSurface of Object.values(previousEntities.surfaces)) {
    if (prevSurface.session_id !== sessionId) continue;
    if (prevSurface.state === 'deleted') continue;
    if (isPreservedA2uiSurface(prevSurface, previousEntities.messages)) continue;
    const nextSurface = nextSurfaces[prevSurface.id];
    if (!nextSurface) return true;
    if (nextSurface.state === 'deleted') return true;
    if (isPreservedA2uiSurface(nextSurface, nextMessages)) return true;
    if (nextSurface.revision < prevSurface.revision) return true;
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
