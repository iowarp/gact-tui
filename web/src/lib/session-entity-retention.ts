import { pruneSessionTranscriptWindow, type EntityState } from '@clio/core/v3';

export { pruneSessionTranscriptWindow };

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

function withoutSessionCursorEntries(
  cursors: Record<string, number> | undefined,
  sessionId: string,
): Record<string, number> | undefined {
  if (!cursors) return cursors;
  const prefix = `${sessionId}\0`;
  let changed = false;
  const kept: Record<string, number> = {};
  for (const [key, value] of Object.entries(cursors)) {
    if (key.startsWith(prefix)) {
      changed = true;
      continue;
    }
    kept[key] = value;
  }
  return changed ? kept : cursors;
}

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
  next.message_snapshot_cursors = withoutSessionCursorEntries(
    entities.message_snapshot_cursors,
    sessionId,
  );
  next.deleted_message_cursors = withoutSessionCursorEntries(
    entities.deleted_message_cursors,
    sessionId,
  );
  if (entities.reconciled_session_cursors && sessionId in entities.reconciled_session_cursors) {
    const { [sessionId]: _removedFloor, ...keptFloors } = entities.reconciled_session_cursors;
    next.reconciled_session_cursors = keptFloors;
  }
  if (entities.session_cursors && sessionId in entities.session_cursors) {
    const { [sessionId]: _removedCursor, ...keptCursors } = entities.session_cursors;
    next.session_cursors = keptCursors;
  }
  const cursorPrefix = `${sessionId}\0`;
  if (entities.processed_cursors.some((entry) => entry.startsWith(cursorPrefix))) {
    next.processed_cursors = entities.processed_cursors.filter(
      (entry) => !entry.startsWith(cursorPrefix),
    );
  }
  return next;
}
