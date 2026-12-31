/**
 * Where a frame's tab keys (⇧V, ⇧L, C) answer: the whole pocket showing it, so
 * they also work with focus on its tab or the strip, but only while it shows.
 * Elsewhere (a file card in the conversation) only the frame itself.
 */
export function frameKeyRegion(frame: Element | null): Element | null {
  if (!frame?.isConnected || !frame.getClientRects().length) return null;
  return frame.closest('[data-workbench-pocket]') ?? frame;
}
