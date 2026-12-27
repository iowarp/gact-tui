import { useSyncExternalStore } from 'react';
import type { ConnectionSettings } from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';

/**
 * The message typed while the desktop's local service is still starting.
 *
 * The startup page's composer writes it here; once the desktop's own local
 * service answers, the connection opens a new conversation, whose composer
 * takes the text and, when the person asked to send it, sends it as soon as
 * it can. Any other connection never sees, auto-submits, or consumes it.
 */
export interface StartupMessage {
  text: string;
  /** The person pressed Send: it goes out once the service is ready. */
  queued: boolean;
}

export interface StartupMessageOwnership {
  settings: ConnectionSettings | undefined;
  managedConnection: ConnectionSettings | undefined;
  managedConnectionReady: boolean;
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

/**
 * True only when `settings` is the resolved desktop-managed local service for
 * this launch: ready, non-infrastructure, and matching normalized endpoint and
 * bearer-token scope.
 */
export function ownsStartupMessage({
  settings,
  managedConnection,
  managedConnectionReady,
}: StartupMessageOwnership): boolean {
  if (!managedConnectionReady || !managedConnection || !settings) return false;
  if (settings.infrastructure !== undefined) return false;
  return connectionScope(settings) === connectionScope(managedConnection);
}

function readRawStartupMessage(): StartupMessage {
  return current;
}

export function readStartupMessage(ownership: StartupMessageOwnership): StartupMessage {
  return ownsStartupMessage(ownership) ? current : EMPTY;
}

export function hasStartupMessage(ownership: StartupMessageOwnership): boolean {
  return ownsStartupMessage(ownership) && current.text.trim().length > 0;
}

export function setStartupMessageText(text: string) {
  publish({ text, queued: current.queued && text.trim().length > 0 });
}

export function queueStartupMessage(queued: boolean) {
  publish({ ...current, queued: queued && current.text.trim().length > 0 });
}

/**
 * Keep a queued startup message's text in sync while the managed new-conversation
 * composer is still waiting for defaults/readiness, so edits survive switching
 * away and returning; clearing the text cancels the queued startup message.
 */
export function syncQueuedStartupMessageText(
  ownership: StartupMessageOwnership,
  text: string,
): void {
  if (!ownsStartupMessage(ownership) || !current.queued) return;
  if (text.trim().length === 0) {
    carried = true;
    publish(EMPTY);
    return;
  }
  if (current.text !== text) publish({ text, queued: true });
}

/**
 * Atomically claim the queued startup message right before dispatch so it sends
 * at most once and only while the managed local connection is still active.
 */
export function claimQueuedStartupMessage(ownership: StartupMessageOwnership): boolean {
  if (!ownsStartupMessage(ownership) || !current.queued || current.text.trim().length === 0) {
    return false;
  }
  carried = true;
  publish(EMPTY);
  return true;
}

/** Hand the message to the managed local conversation that owns it, once. */
export function takeStartupMessage(ownership: StartupMessageOwnership): StartupMessage {
  if (!ownsStartupMessage(ownership)) return EMPTY;
  const taken = current;
  if (taken.text.trim().length > 0) carried = true;
  if (taken !== EMPTY) publish(EMPTY);
  return taken;
}

/**
 * The person typed a first message while the local service started: they are
 * already working, so first-run guides that would cover the conversation stay
 * away on that local service.
 */
export function startedWithMessage(ownership: StartupMessageOwnership): boolean {
  return ownsStartupMessage(ownership) && (carried || current.text.trim().length > 0);
}

export function useStartupMessage(): StartupMessage {
  return useSyncExternalStore(subscribe, readRawStartupMessage, readRawStartupMessage);
}
