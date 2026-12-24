import { inTauri } from '@/lib/transport/tauri-runtime';

let revealed = false;
const revealListeners = new Set<() => void>();

/** Mark the startup window as on screen and run the work that waited for it. */
export function notifyStartupWindowRevealed() {
  if (revealed) return;
  revealed = true;
  for (const listener of Array.from(revealListeners)) {
    revealListeners.delete(listener);
    listener();
  }
}

/**
 * Run `listener` once the desktop startup window has been revealed, or at once
 * in a browser where the window is already on screen.
 */
export function onStartupWindowRevealed(listener: () => void): () => void {
  if (!inTauri() || revealed) {
    listener();
    return () => undefined;
  }
  revealListeners.add(listener);
  return () => {
    revealListeners.delete(listener);
  };
}
