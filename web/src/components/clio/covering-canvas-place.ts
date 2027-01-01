/*
 * A canvas enlarged over the conversation hides what the conversation asks: the agent's question
 * whether it may run a command is under it, and a person who talks to a view that fills the
 * window sees only that nothing goes on. While it covers the conversation, the canvas has a place
 * at its top for those questions, and the conversation's own panel of them is drawn there
 * (covering-canvas.tsx): the one panel, moved, not a second one.
 */

let place: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The canvas names its place for the conversation's questions while it covers it; `null` after. */
export function setCoveringCanvasPlace(element: HTMLElement | null): void {
  if (place === element) return;
  place = element;
  for (const listener of listeners) listener();
}

export function subscribeToCoveringCanvasPlace(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const coveringCanvasPlace = (): HTMLElement | null => place;
