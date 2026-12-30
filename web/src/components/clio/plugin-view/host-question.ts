import type { HostPlace } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/**
 * The words of the question about a host a page tried to reach, shared by the view that asks
 * it itself and the permission card of a conversation.
 */

/** What one question about a host is about; `method` and `signIn` are empty when it is not that. */
export interface HostAskAbout {
  host: string;
  method: string;
  signIn: string;
  plugin: string;
}

/** Methods whose request is a body to send, as a person would say it. */
const SENDS = new Set(['POST', 'PUT', 'PATCH']);

/** The question above a view. */
export function hostAskTitle({ host, method, signIn, plugin }: HostAskAbout): string {
  if (signIn) return t`Let ${plugin} use your ${signIn} sign-in at ${host}?`;
  if (SENDS.has(method)) return t`Let ${plugin} send data to ${host}?`;
  if (method === 'DELETE') return t`Let ${plugin} delete data at ${host}?`;
  if (method) return t`Let ${plugin} send ${method} requests to ${host}?`;
  return t`Let ${plugin} connect to ${host}?`;
}

/** The same, naming what a yes allows, on the permission card of a conversation. */
export function hostAskAction({ host, method, signIn, plugin }: HostAskAbout): string {
  if (signIn) return t`Let ${plugin} use your ${signIn} sign-in at ${host}`;
  if (SENDS.has(method)) return t`Let ${plugin} send data to ${host}`;
  if (method === 'DELETE') return t`Let ${plugin} delete data at ${host}`;
  if (method) return t`Let ${plugin} send ${method} requests to ${host}`;
  return t`Let ${plugin} connect to ${host}`;
}

/** Why it is asked, for each thing the question is about. `view` is empty when a tool asks. */
export function hostAskReasons({
  method,
  signIn,
  plugin,
  view,
}: Omit<HostAskAbout, 'host'> & { view: string }): string[] {
  const who = view || plugin;
  const reasons: string[] = [];
  if (method)
    reasons.push(
      t`${who} wants to send a ${method} request, which can change something there. This part of ${plugin} only reads unless you allow more.`,
    );
  if (signIn)
    reasons.push(
      t`${who} wants to send your ${signIn} sign-in there, and you have not connected this address yourself.`,
    );
  if (!reasons.length)
    reasons.push(t`${who} tried to connect to it, and ${plugin} does not list it.`);
  return reasons;
}

/** Seen from the computer CLIO is shown on, which is where a page runs. */
export function hostPlaceText(place: HostPlace): string {
  if (place === 'this_computer') return t`It is on this computer, the one you are using now.`;
  if (place === 'local_network') return t`It is on your local network.`;
  return t`It is on the internet.`;
}

export function hostNeedsHttpsText(): string {
  return t`This page is open over HTTPS, so your browser blocks it until that service has HTTPS too.`;
}
