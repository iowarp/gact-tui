import { useEffect, useRef } from 'react';

const OPEN_CLIO_MENU_EVENT = 'clio:open-clio-menu';

/** Asks a phone layout to open its left sheet, where the machines menu lives. */
export const OPEN_LEFT_SHEET_EVENT = 'clio:open-left-sheet';

/** Asks the left bar to open its New workspace dialog. */
export const NEW_WORKSPACE_EVENT = 'clio:new-workspace';

/** Which view of the machines menu a request opens, and how its connect view starts. */
export interface ClioMenuRequest {
  view?: 'list' | 'connect';
  reach?: 'ssh' | 'direct';
  install?: boolean;
}

/**
 * Asks the page to open its machines menu. Returns false when no visible
 * menu took the request.
 */
export function requestClioMenu(detail: ClioMenuRequest = {}): boolean {
  return !window.dispatchEvent(
    new CustomEvent<ClioMenuRequest>(OPEN_CLIO_MENU_EVENT, { cancelable: true, detail }),
  );
}

const PENDING_REQUEST_MS = 2000;
let pendingSince = 0;
let pendingDetail: ClioMenuRequest = {};

/**
 * Opens the machines menu as soon as one mounts: on a phone it lives in the
 * closed left sheet, which the caller opens next.
 */
export function requestClioMenuOnMount(detail: ClioMenuRequest = {}): void {
  if (!requestClioMenu(detail)) {
    pendingSince = performance.now();
    pendingDetail = detail;
  }
}

/**
 * Opens the machines menu from a control outside the left bar: at once when
 * one is visible, else in the phone's left sheet, which this opens.
 */
export function openMachinesMenu(detail: ClioMenuRequest = {}): void {
  if (requestClioMenu(detail)) return;
  requestClioMenuOnMount(detail);
  window.dispatchEvent(new Event(OPEN_LEFT_SHEET_EVENT));
}

/**
 * Opens this machines menu when another control asks for it. `enabled` may be
 * a check made at request time, so a covered menu lets the request fall through.
 */
export function useClioMenuRequest(
  open: (request: ClioMenuRequest) => void,
  enabled: boolean | (() => boolean) = true,
): void {
  const openRef = useRef(open);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    openRef.current = open;
    enabledRef.current = enabled;
  });
  const listening = enabled !== false;
  useEffect(() => {
    if (!listening) return;
    const takes = () => {
      const current = enabledRef.current;
      return typeof current === 'function' ? current() : current;
    };
    if (pendingSince && performance.now() - pendingSince < PENDING_REQUEST_MS) {
      if (takes()) {
        pendingSince = 0;
        openRef.current(pendingDetail);
      }
    } else pendingSince = 0;
    const listener = (event: Event) => {
      if (!takes()) return;
      event.preventDefault();
      openRef.current((event as CustomEvent<ClioMenuRequest | null>).detail ?? {});
    };
    window.addEventListener(OPEN_CLIO_MENU_EVENT, listener);
    return () => window.removeEventListener(OPEN_CLIO_MENU_EVENT, listener);
  }, [listening]);
}
