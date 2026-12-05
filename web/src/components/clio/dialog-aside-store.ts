import { useEffect, useSyncExternalStore } from 'react';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  type OpeningBrowserPageDetail,
} from '@/lib/html-in-browser';

/*
 * A server's dialog is a modal, so a page one of its buttons opens in the
 * in-app Browser (Open the sign-in page) would open under its scrim, dimmed
 * and unusable. While a dialog is open, a page opening makes every open dialog
 * step aside: it leaves the screen without closing, so its cancel action never
 * fires and the ask it carries stays pending. It returns when the Browser
 * beside a plugin page closes, or when the person picks Back to it.
 *
 * The state lives here, not in the dialog, because a server's update can
 * remount the dialog while the page is open; a remounted dialog stays aside.
 */

/** How long no dialog may be open before a later dialog shows again. */
const RELEASE_MS = 1000;

let openDialogs = 0;
let openSheets = 0;
let aside = false;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setAside(next: boolean) {
  if (aside === next) return;
  aside = next;
  notify();
}

function pageOpening(event: Event) {
  if (openDialogs === 0) return;
  const detail = (event as CustomEvent<Partial<OpeningBrowserPageDetail>>).detail;
  if (event.type === OPENING_BROWSER_PAGE_EVENT && detail?.status !== 'opening') return;
  setAside(true);
}

function watch() {
  window.addEventListener(OPENING_BROWSER_PAGE_EVENT, pageOpening);
  window.addEventListener(OPEN_BROWSER_PAGE_EVENT, pageOpening);
}

function unwatch() {
  window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, pageOpening);
  window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, pageOpening);
}

/** Lets an open dialog step aside for a page it opens. */
export function useDialogStepsAsideForPages(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    if (openDialogs === 0) watch();
    openDialogs += 1;
    return () => {
      openDialogs -= 1;
      if (openDialogs > 0) return;
      // A dialog the server remounts or reopens at once keeps its place aside.
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined;
        if (openDialogs > 0) return;
        unwatch();
        setAside(false);
      }, RELEASE_MS);
    };
  }, [open]);
}

export function useDialogsAside(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => aside,
    () => false,
  );
}

/** True while the Browser beside a plugin page is open. */
export function useBrowserSheetShown(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openSheets > 0,
    () => false,
  );
}

/** Marks the Browser beside a plugin page as open while `open`. */
export function useBrowserSheetOpen(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    openSheets += 1;
    notify();
    return () => {
      openSheets -= 1;
      notify();
    };
  }, [open]);
}

/** Brings the dialogs that stepped aside back. */
export function returnDialogs(): void {
  setAside(false);
}
