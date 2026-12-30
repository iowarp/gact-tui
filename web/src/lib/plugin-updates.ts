import {
  decodeEventEnvelope,
  pluginFilesUpdatedSchema,
  type PluginFileUpdate,
  type TransportFrame,
} from '@clio/core/v3';
import { useSyncExternalStore } from 'react';

/**
 * The plugin files that changed in a conversation while it is open here, from the
 * `session.updated` events with `reason: "plugin_updated"`. A person is told once, in the
 * conversation, and can go back. What was accepted or changed before the conversation was
 * opened is on the plugin's page.
 */

const NONE: readonly PluginFileUpdate[] = [];
const changed = new Map<string, readonly PluginFileUpdate[]>();
/** Plugins the person went back on here: the event that follows is what they just did. */
const goneBack = new Set<string>();
const listeners = new Set<() => void>();

const keyOf = (sessionId: string, ref: string) => JSON.stringify([sessionId, ref]);

function put(sessionId: string, rows: readonly PluginFileUpdate[]): void {
  if (rows.length) changed.set(sessionId, rows);
  else changed.delete(sessionId);
  for (const listener of listeners) listener();
}

/** Keep what a live frame says changed. A replayed frame tells of something long past. */
export function dispatchPluginUpdateFrame(
  frame: TransportFrame,
  sessionId: string,
  { live = false }: { live?: boolean } = {},
): void {
  if (!live || frame.eventName !== 'session.updated') return;
  const read = pluginFilesUpdatedSchema.safeParse(decodeEventEnvelope(frame.data).payload);
  if (!read.success) return; // another reason
  let rows = changed.get(sessionId) ?? NONE;
  for (const file of read.data.files) {
    rows = rows.filter(({ ref }) => ref !== file.ref);
    if (goneBack.delete(keyOf(sessionId, file.ref))) continue;
    if (file.kind === 'changed') rows = [...rows, file];
  }
  put(sessionId, rows);
}

/** The person went back to the version before, or has read that it changed. */
export function settlePluginUpdate(
  sessionId: string,
  ref: string,
  { wentBack = false }: { wentBack?: boolean } = {},
): void {
  if (wentBack) goneBack.add(keyOf(sessionId, ref));
  put(
    sessionId,
    (changed.get(sessionId) ?? NONE).filter((file) => file.ref !== ref),
  );
}

export function usePluginUpdates(sessionId: string): readonly PluginFileUpdate[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => changed.get(sessionId) ?? NONE,
  );
}
