import { brand } from '@brand';
import { ph, t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { isMacOS } from '@clio/view-kit/react/platform';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { runDesktopWindowAction, type DesktopWindowAction } from './desktop-window';

/*
 * The frameless desktop window's own chrome: one 56px band across the window,
 * the window buttons fixed at its right end on Windows and Linux, and macOS's
 * traffic lights over its left end. Bands that run under the window buttons
 * leave `--window-controls-width` free at their end.
 */

/** The window buttons: three 40px hit areas and their 6px margin. */
const WINDOW_CONTROLS_WIDTH = '126px';
/** macOS's traffic lights at trafficLightPosition x 18, and room after them. */
const TRAFFIC_LIGHTS_WIDTH = '72px';
const CLOSE_PROMPT_EVENT = 'clio:close-prompt';
const OPEN_APP_MENU_EVENT = 'clio:open-app-menu';

/** Whether this window draws its own minimize, maximize and close buttons. */
export function drawsWindowControls(): boolean {
  return inTauri() && !isMacOS();
}

/** Whether macOS's traffic lights sit over the window's top-left corner. */
export function hasTrafficLights(): boolean {
  return inTauri() && isMacOS();
}

/** Publishes the room the window's own controls take, for bands that run under them. */
export function installWindowChromeMetrics(): void {
  const style = document.documentElement.style;
  style.setProperty(
    '--window-controls-width',
    drawsWindowControls() ? WINDOW_CONTROLS_WIDTH : '0px',
  );
  style.setProperty('--traffic-lights-width', hasTrafficLights() ? TRAFFIC_LIGHTS_WIDTH : '0px');
  document.documentElement.toggleAttribute('data-traffic-lights', hasTrafficLights());
}

export async function runWindowAction(action: DesktopWindowAction): Promise<void> {
  try {
    await runDesktopWindowAction(action);
  } catch (error) {
    console.error(`Desktop window action failed: ${action}`, error);
    // Quit tears the app down whether or not this promise resolves: the host
    // hides the window and starts teardown before it answers, so a slow or
    // rejected invoke is expected there, and a toast would be spurious.
    if (action === 'quit') return;
    toast.error(t`${ph({ wordmark: brand.wordmark })} could not update the desktop window.`);
  }
}

function useWindowEvent(name: string, handler: () => void): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    const listener = () => handlerRef.current();
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  }, [name]);
}

/** Opens the "Keep running?" prompt the window's close button opens. */
export function requestClosePrompt(): void {
  window.dispatchEvent(new Event(CLOSE_PROMPT_EVENT));
}

export function useClosePromptRequests(open: () => void): void {
  useWindowEvent(CLOSE_PROMPT_EVENT, open);
}

/** Opens the ☰ menu of whichever band shows it (a bare Alt press). */
export function requestAppMenu(): void {
  window.dispatchEvent(new Event(OPEN_APP_MENU_EVENT));
}

export function useAppMenuRequests(open: () => void): void {
  useWindowEvent(OPEN_APP_MENU_EVENT, open);
}

/** Whether the desktop window is maximized, following the window's resizes. */
export function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!inTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const current = getCurrentWindow();
      const read = () =>
        void current.isMaximized().then(
          (value) => !disposed && setMaximized(value),
          () => undefined,
        );
      read();
      const dispose = await current.onResized(read);
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  return maximized;
}
