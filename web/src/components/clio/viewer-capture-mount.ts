/**
 * A capture of a surface must show its viewers, not their "loads when it scrolls into
 * view" placeholders. A gated viewer that has not mounted marks its frame deferred;
 * a capture asks those frames to mount for its duration and releases them after.
 */
export const VIEWER_CAPTURE_MOUNT = 'clio:viewer-capture-mount';
export const VIEWER_CAPTURE_RELEASE = 'clio:viewer-capture-release';
/** On a gate's frame while its viewer is not mounted because it is off screen. */
export const VIEWER_DEFERRED_ATTRIBUTE = 'data-viewer-deferred';
/**
 * On a gate's frame while its viewer is off screen, whether deferred or mounted only
 * for a capture. Nothing inside it is part of the view a person sees: it neither keeps
 * the view from being ready for a capture nor changes the view's revision, so a capture
 * that mounts it is not invalidated by its own mount.
 */
export const VIEWER_OFFSCREEN_ATTRIBUTE = 'data-viewer-offscreen';

/** Gates whose viewer is mounted only because a capture is running. */
export const CAPTURE_MOUNTED_VIEWERS = `[${VIEWER_OFFSCREEN_ATTRIBUTE}]:not([${VIEWER_DEFERRED_ATTRIBUTE}])`;

/** Whether `node` is inside (or is) an off-screen gated viewer, or no longer in the page. */
export function inOffscreenViewer(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  return !node.isConnected || Boolean(element?.closest(`[${VIEWER_OFFSCREEN_ATTRIBUTE}]`));
}

/** Selectors for gated viewers or media placeholders that defer loading while off screen. */
const CAPTURE_GATE_SELECTOR = '[data-slot="viewer-file-gate"], [data-slot="a2ui-media-loading"]';

function gates(target: HTMLElement): HTMLElement[] {
  return [
    ...(target.matches(CAPTURE_GATE_SELECTOR) ? [target] : []),
    ...target.querySelectorAll<HTMLElement>(CAPTURE_GATE_SELECTOR),
  ];
}

/** Mount every gated viewer inside `target` while `work` runs, then release them. */
export async function withGatedViewersMounted<T>(
  target: HTMLElement,
  work: () => Promise<T>,
): Promise<T> {
  const held = gates(target);
  for (const gate of held) gate.dispatchEvent(new Event(VIEWER_CAPTURE_MOUNT));
  try {
    return await work();
  } finally {
    for (const gate of held) gate.dispatchEvent(new Event(VIEWER_CAPTURE_RELEASE));
  }
}
