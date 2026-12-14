import type { EntityState } from '@clio/core/v3';

const SESSION_MAPS = [
  'messages',
  'tools',
  'runs',
  'tasks',
  'subagents',
  'artifacts',
  'context',
  'surfaces',
  'usage',
  'variant_runs',
  'a2ui_action_lifecycles',
] as const;

/** Drop expired session bodies while preserving navigation metadata and live cross-references. */
export function withoutSessionData(entities: EntityState, sessionId: string): EntityState {
  const referenced = new Set<string>();
  for (const message of Object.values(entities.messages)) {
    if (message.session_id === sessionId) continue;
    for (const block of message.blocks)
      for (const [key, value] of Object.entries(block)) {
        if (key.endsWith('_id') && typeof value === 'string') referenced.add(value);
      }
  }
  const next = { ...entities };
  const removed = new Set<string>();
  for (const map of SESSION_MAPS) {
    const rows = Reflect.get(entities, map) as Record<string, unknown> | undefined;
    if (!rows) continue;
    const kept = Object.fromEntries(
      Object.entries(rows).filter(([id, value]) => {
        if (
          value &&
          typeof value === 'object' &&
          'session_id' in value &&
          value.session_id === sessionId &&
          !referenced.has(id)
        ) {
          removed.add(id);
          return false;
        }
        return true;
      }),
    );
    Reflect.set(next, map, kept);
  }
  next.revisions = Object.fromEntries(
    Object.entries(entities.revisions).filter(([id]) => !removed.has(id)),
  );
  return next;
}

const WINDOW_PRUNED_MAPS = [
  'tools',
  'tasks',
  'subagents',
  'surfaces',
  'a2ui_action_lifecycles',
] as const;

const ACTIVE_ENTITY_STATES = new Set([
  'running',
  'queued',
  'pending',
  'waiting_user',
  'waiting_permission',
]);

/**
 * Evict messages of `sessionId` outside `keepMessageIds` together with any
 * session-scoped tool/task/subagent/surface records that are neither active nor
 * referenced by any remaining message. A surface that no evicted message owns
 * stays. Returns `entities` unchanged when nothing is outside the window.
 */
export function pruneSessionTranscriptWindow(
  entities: EntityState,
  sessionId: string,
  keepMessageIds: ReadonlySet<string>,
): EntityState {
  const removed = new Set<string>();
  const keptMessages: EntityState['messages'] = {};
  for (const [id, message] of Object.entries(entities.messages)) {
    if (message.session_id === sessionId && !keepMessageIds.has(id)) {
      removed.add(id);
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
  for (const surface of Object.values(entities.surfaces)) {
    if (!surface.message_id || !removed.has(surface.message_id)) referenced.add(surface.id);
  }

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
        const entityState =
          'state' in value && typeof value.state === 'string'
            ? value.state
            : 'status' in value && typeof value.status === 'string'
              ? value.status
              : undefined;
        if (!entityState || !ACTIVE_ENTITY_STATES.has(entityState)) {
          removed.add(id);
          mapChanged = true;
          continue;
        }
      }
      kept[id] = value;
    }
    if (mapChanged) Reflect.set(next, map, kept);
  }

  next.revisions = Object.fromEntries(
    Object.entries(entities.revisions).filter(([id]) => !removed.has(id)),
  );
  return next;
}
