import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  OPENING_BROWSER_PAGE_EVENT,
  type OpeningBrowserPageDetail,
} from '@clio/view-kit/a2ui/browser-page-events';
import { dialogsOwnPageOpens } from '@clio/view-kit/a2ui/dialog-aside-store';
import { browserOpeningTabId } from './workbench-open-request';
import type { WorkbenchTab } from './workbench-shared';

/**
 * A dialog's page that failed to open: the dialog comes back and says why, so
 * the tab that said it was opening goes rather than repeating it. A canvas
 * that opened only for that page closes again.
 */
export function useWithdrawFailedPageTab({
  tabs,
  closeTab,
  canvasVisible,
  hideCanvas,
}: {
  tabs: RefObject<{ tabs: readonly WorkbenchTab[] }>;
  closeTab: (tabId: string) => void;
  canvasVisible: boolean;
  hideCanvas?: () => void;
}) {
  const closeTabRef = useRef(closeTab);
  const canvasVisibleRef = useRef(canvasVisible);
  const hideCanvasRef = useRef(hideCanvas);
  useLayoutEffect(() => {
    closeTabRef.current = closeTab;
    canvasVisibleRef.current = canvasVisible;
    hideCanvasRef.current = hideCanvas;
  });
  useEffect(() => {
    // Whether the canvas was already showing when a dialog's page began
    // opening; one that opened only for it closes again if the page fails.
    let shownBeforeOpening = true;
    const withdraw = (event: Event) => {
      const detail = (event as CustomEvent<OpeningBrowserPageDetail>).detail;
      if (!dialogsOwnPageOpens()) return;
      if (detail.status === 'opening') {
        shownBeforeOpening = canvasVisibleRef.current;
        return;
      }
      if (detail.status !== 'failed') return;
      const id = browserOpeningTabId(detail.sessionId);
      if (tabs.current.tabs.some((tab) => tab.id === id)) closeTabRef.current(id);
      if (!shownBeforeOpening) hideCanvasRef.current?.();
      shownBeforeOpening = true;
    };
    window.addEventListener(OPENING_BROWSER_PAGE_EVENT, withdraw);
    return () => window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, withdraw);
  }, [tabs]);
}
