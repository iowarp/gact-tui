import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { coveringCanvasPlace, subscribeToCoveringCanvasPlace } from './covering-canvas-place';

/** Its children where they are, or at the top of the canvas while it covers the conversation. */
export function OnCoveringCanvas({ children }: { children: ReactNode }) {
  const at = useSyncExternalStore(subscribeToCoveringCanvasPlace, coveringCanvasPlace, () => null);
  return at ? createPortal(children, at) : children;
}
