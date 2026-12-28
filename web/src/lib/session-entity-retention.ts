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

function withoutSessionsCursorEntries(
  cursors: Record<string, number> | undefined,
  sessionIds: ReadonlySet<string>,
): Record<string, number> | undefined {
  if (!cursors || sessionIds.size === 0) return cursors;
  let changed = false;
  const kept: Record<string, number> = {};
  for (const [key, value] of Object.entries(cursors)) {
    const sep = key.indexOf('\0');
    if (sep > 0 && sessionIds.has(key.slice(0, sep))) {
      changed = true;
      continue;
    }
    kept[key] = value;
  }
  return changed ? kept : cursors;
}

function withoutKeys<T>(
  record: Record<string, T> | undefined,
  keysToDrop: ReadonlySet<string>,
): Record<string, T> | undefined {
  if (!record || keysToDrop.size === 0) return record;
  let changed = false;
  const kept: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (keysToDrop.has(key)) {
      changed = true;
      continue;
    }
    kept[key] = value;
  }
  return changed ? kept : record;
}

/** Drop session bodies for one or more sessions in a single pass while preserving cross-references. */
export function withoutSessionsData(
  entities: EntityState,
  sessionIds: ReadonlySet<string>,
): EntityState {
  if (sessionIds.size === 0) return entities;
  const referenced = new Set<string>();
  for (const message of Object.values(entities.messages)) {
    if (sessionIds.has(message.session_id)) continue;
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
          typeof value.session_id === 'string' &&
          sessionIds.has(value.session_id) &&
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
  next.message_snapshot_cursors = withoutSessionsCursorEntries(
    entities.message_snapshot_cursors,
    sessionIds,
  );
  next.deleted_message_cursors = withoutSessionsCursorEntries(
    entities.deleted_message_cursors,
    sessionIds,
  );
  next.cleared_session_cursors = withoutKeys(entities.cleared_session_cursors, sessionIds);
  next.rollback_session_cursors = withoutKeys(entities.rollback_session_cursors, sessionIds);
  next.artifact_cursors = withoutKeys(entities.artifact_cursors, removed);
  next.reconciled_session_cursors = withoutKeys(entities.reconciled_session_cursors, sessionIds);
  next.session_cursors = withoutKeys(entities.session_cursors, sessionIds);
  if (
    entities.processed_cursors.some((entry) => {
      const sep = entry.indexOf('\0');
      return sep > 0 && sessionIds.has(entry.slice(0, sep));
    })
  ) {
    next.processed_cursors = entities.processed_cursors.filter((entry) => {
      const sep = entry.indexOf('\0');
      return !(sep > 0 && sessionIds.has(entry.slice(0, sep)));
    });
  }
  return next;
}

/** Drop expired session bodies while preserving navigation metadata and live cross-references. */
export function withoutSessionData(entities: EntityState, sessionId: string): EntityState {
  return withoutSessionsData(entities, new Set([sessionId]));
}
