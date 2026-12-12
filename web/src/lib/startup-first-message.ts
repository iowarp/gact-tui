import { useSyncExternalStore } from 'react';

/**
 * The message typed while the desktop's local service is still starting.
 *
 * The startup page's composer writes it here; once the service answers, the
 * connection opens a new conversation, whose composer takes the text and, when
 * the person asked to send it, sends it as soon as it can.
 */
export interface StartupMessage {
  text: string;
  /** The person pressed Send: it goes out once the service is ready. */
  queued: boolean;
}

const EMPTY: StartupMessage = { text: '', queued: false };
let current: StartupMessage = EMPTY;
let carried = false;
const listeners = new Set<() => void>();

function publish(next: StartupMessage) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readStartupMessage(): StartupMessage {
  return current;
}

export function hasStartupMessage(): boolean {
  return current.text.trim().length > 0;
}

export function setStartupMessageText(text: string) {
  publish({ text, queued: current.queued && text.trim().length > 0 });
}

export function queueStartupMessage(queued: boolean) {
  publish({ ...current, queued: queued && current.text.trim().length > 0 });
}

/** Hand the message to the conversation that takes it, once. */
export function takeStartupMessage(): StartupMessage {
  const taken = current;
  if (taken.text.trim().length > 0) carried = true;
  if (taken !== EMPTY) publish(EMPTY);
  return taken;
}

/**
 * The person typed a first message while the service started: they are already
 * working, so first-run guides that would cover the conversation stay away.
 */
export function startedWithMessage(): boolean {
  return carried || hasStartupMessage();
}

export function useStartupMessage(): StartupMessage {
  return useSyncExternalStore(subscribe, readStartupMessage, readStartupMessage);
}
