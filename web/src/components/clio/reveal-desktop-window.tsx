import { useEffect } from 'react';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { revealStartupWindow } from '@/tauri/desktop-window';

let revealed = false;
let revealStarted = false;
const revealListeners = new Set<() => void>();

function notifyStartupWindowRevealed() {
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

/** The desktop window stays hidden until the first committed frame (#739 B2). */
export function RevealDesktopWindow() {
  useEffect(() => {
    if (!inTauri()) {
      notifyStartupWindowRevealed();
      return;
    }
    if (revealStarted) return;
    revealStarted = true;
    void revealStartupWindow()
      .catch(() => undefined)
      .finally(notifyStartupWindowRevealed);
  }, []);
  return null;
}
