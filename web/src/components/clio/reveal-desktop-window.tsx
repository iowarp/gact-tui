import { useEffect } from 'react';
import { notifyStartupWindowRevealed } from '@/lib/startup-window-reveal';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { revealStartupWindow } from '@/tauri/desktop-window';

let revealStarted = false;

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
