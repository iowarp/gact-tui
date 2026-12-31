import {
  decodeEventEnvelope,
  pluginFilesUpdatedSchema,
  type PluginFileUpdate,
  type TransportFrame,
} from '@clio/core/v3';
import { useSyncExternalStore } from 'react';

/**
 * The plugins that changed in a conversation while it is open here, from the
 * `session.updated` events with `reason: "plugin_updated"`. A person is told once, in the
 * conversation: that one changed, with the way back, or where the views of one that joined are.
 * A tab the agent made in this conversation is what the person asked for, so it opens by itself
 * instead. What was accepted or changed before the conversation was opened is on the plugin's
 * page.
 */

/** A tab of a plugin: `<plugin>/<tab>` in the conversation's list of them. */
export interface PluginTabAsked {
  sessionId: string;
  tabId: string;
  /** It opens because the agent made it, not because the person asked for it just now. */
  byAgent?: boolean;
}

const NONE: readonly PluginFileUpdate[] = [];
const changed = new Map<string, readonly PluginFileUpdate[]>();
/** Plugins the person went back on here: the event that follows is what they just did. */
const goneBack = new Set<string>();
const listeners = new Set<() => void>();
const tabListeners = new Set<(asked: PluginTabAsked) => void>();

const keyOf = (sessionId: string, ref: string) => JSON.stringify([sessionId, ref]);

function put(sessionId: string, rows: readonly PluginFileUpdate[]): void {
  if (rows.length) changed.set(sessionId, rows);
  else changed.delete(sessionId);
  for (const listener of listeners) listener();
}

const isTab = ({ view }: PluginFileUpdate['views'][number]) => view === 'tab';

/** Open a plugin's tab in the workbench, as soon as the conversation lists it. */
export function openPluginTabHere(
  sessionId: string,
  ref: string,
  tab: string,
  { byAgent }: { byAgent?: boolean } = {},
): void {
  const tabId = `${ref.slice(ref.lastIndexOf('/') + 1)}/${tab}`;
  for (const listener of tabListeners) listener({ sessionId, tabId, byAgent });
}

export function subscribePluginTabAsked(listener: (asked: PluginTabAsked) => void): () => void {
  tabListeners.add(listener);
  return () => tabListeners.delete(listener);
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
    const opens = file.made_here ? file.views.find(isTab) : undefined;
    if (opens) openPluginTabHere(sessionId, file.ref, opens.name, { byAgent: true });
    const views = file.views.filter((view) => view !== opens);
    if (file.kind === 'changed' || (file.kind === 'joined' && views.length))
      rows = [...rows, { ...file, views }];
  }
  put(sessionId, rows);
}

/** The person went back to the version before, or has read what became of it. */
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
