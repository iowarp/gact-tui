import type { HostPlace } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/**
 * The words of the question about a host a page tried to reach, shared by the view that asks
 * it itself and the permission card of a conversation.
 */

/** Seen from the computer CLIO is shown on, which is where a page runs. */
export function hostPlaceText(place: HostPlace): string {
  if (place === 'this_computer') return t`It is on this computer, the one you are using now.`;
  if (place === 'local_network') return t`It is on your local network.`;
  return t`It is on the internet.`;
}

export function hostNeedsHttpsText(): string {
  return t`This page is open over HTTPS, so your browser blocks it until that service has HTTPS too.`;
}
