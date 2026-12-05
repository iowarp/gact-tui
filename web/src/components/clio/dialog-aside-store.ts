import { useEffect, useState, useSyncExternalStore } from 'react';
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
/** Why the last page a dialog opened did not open, until the next open or the dialog closes. */
let failure: string | undefined;
/** The open dialogs' titles, oldest first; the newest names the way back. */
let titles: { id: symbol; title: string }[] = [];
/** Views that place the way back in their own layout (a conversation's lane), oldest first. */
let hosts: symbol[] = [];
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
  if (event.type === OPENING_BROWSER_PAGE_EVENT && detail?.status === 'failed') {
    // The view the page was opening in shows the failure too, with Try again.
    failure = detail.error ?? '';
    notify();
    return;
  }
  if (failure !== undefined) {
    failure = undefined;
    notify();
  }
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

/**
 * Lets an open dialog step aside for a page it opens; `title` names the way
 * back to it. True while this dialog is the newest open one, the one that
 * places the way back when no view hosts it.
 */
export function useDialogStepsAsideForPages(open: boolean, title: string): boolean {
  const [id] = useState(() => Symbol('dialog'));
  useEffect(() => {
    if (!open) return;
    titles = [...titles, { id, title }];
    notify();
    return () => {
      titles = titles.filter((item) => item.id !== id);
      notify();
    };
  }, [id, open, title]);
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
        failure = undefined;
        setAside(false);
        notify();
      }, RELEASE_MS);
    };
  }, [open]);
  return useSyncExternalStore(
    subscribe,
    () => titles.at(-1)?.id === id,
    () => false,
  );
}

export function useDialogsAside(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => aside,
    () => false,
  );
}

/** Why the page an open dialog asked for did not open, if it did not. */
export function useDialogOpenFailure(): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => failure,
    () => undefined,
  );
}

/**
 * The title of the dialog waiting aside while nothing else shows the way back
 * to it; beside a plugin page, closing the Browser is that way.
 */
function returnTitle(): string | undefined {
  if (!aside || openSheets > 0) return undefined;
  return titles.at(-1)?.title;
}

/**
 * Registers a view that places the way back to a dialog waiting aside in its
 * own layout, clear of its controls. The first such view mounted holds it; the
 * returned title is set while this view should show it. A view registers only
 * while it can show it (`enabled`).
 */
export function useDialogReturnHost(enabled: boolean): string | undefined {
  const [id] = useState(() => Symbol('dialog-return-host'));
  useEffect(() => {
    if (!enabled) return;
    hosts = [...hosts, id];
    notify();
    return () => {
      hosts = hosts.filter((host) => host !== id);
      notify();
    };
  }, [enabled, id]);
  return useSyncExternalStore(
    subscribe,
    () => (hosts[0] === id ? returnTitle() : undefined),
    () => undefined,
  );
}

/** The title to show the way back under when no view hosts it. */
export function useUnhostedDialogReturn(): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (hosts.length === 0 ? returnTitle() : undefined),
    () => undefined,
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
