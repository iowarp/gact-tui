import * as React from 'react';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';

const MODAL =
  '[data-slot="dialog-content"], [data-slot="alert-dialog-content"], [data-slot="sheet-content"]';
const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]';

function tabbable(element: HTMLElement): boolean {
  if (element.tabIndex < 0) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
}

/**
 * On macOS, Option Tab moves through every control when keyboard navigation is
 * off, the Safari and WKWebView default. Radix's focus trap only wraps a plain
 * Tab, so Option Tab stuck on a modal's last (or, backwards, first) control.
 * This wraps it the same way.
 */
export function wrapOptionTabInModals(target: Window = window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || !event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.defaultPrevented) return;
    const active = document.activeElement;
    const modal = active instanceof HTMLElement ? active.closest<HTMLElement>(MODAL) : null;
    if (!modal) return;
    const controls = [...modal.querySelectorAll<HTMLElement>(TABBABLE)].filter(tabbable);
    const first = controls[0];
    const last = controls.at(-1);
    const edge = event.shiftKey ? first : last;
    if (!edge || (active !== edge && !(active === modal && event.shiftKey))) return;
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}

/** Open dialogs and sheets; the value says whether a CLIO School practice stage owns it. */
const openModals = new Map<HTMLElement, boolean>();
const modalListeners = new Set<() => void>();

function setModalOpen(node: HTMLElement, open: boolean, practice = false) {
  if (open) openModals.set(node, practice);
  else openModals.delete(node);
  modalListeners.forEach((listener) => listener());
}

/** Whether an open dialog, sheet or menu sits above this element. */
export function isBehindModal(element: Element | null): boolean {
  if (!element) return false;
  for (const modal of openModals.keys()) if (!modal.contains(element)) return true;
  const menu = document.querySelector('[role="menu"][data-state="open"]');
  return Boolean(menu && !menu.contains(element));
}

/** Calls the listener when a dialog or sheet opens or closes. */
export function subscribeToModals(listener: () => void): () => void {
  modalListeners.add(listener);
  return () => modalListeners.delete(listener);
}

/**
 * Whether an app dialog or sheet is open, as opposed to one inside a CLIO
 * School practice stage. A tutorial yields the screen to it.
 */
export function isAppModalOpen(except?: string): boolean {
  for (const [node, practice] of openModals) {
    if (!practice && !(except && node.matches(except))) return true;
  }
  return false;
}

/** `except` names a modal that hosts the caller (a live tutorial's window) rather than covering it. */
export function useAppModalOpen(except?: string): boolean {
  const open = React.useCallback(() => isAppModalOpen(except), [except]);
  return React.useSyncExternalStore(subscribeToModals, open, () => false);
}

let lastBlurred: HTMLElement | null = null;
// Safari and WKWebView do not focus a clicked button: focus goes to its nearest
// focusable ancestor (or the body). The control the pointer pressed is the real
// opener; a key press clears it, so a shortcut keeps the focused element.
const PRESSABLE =
  'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';
const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]';
let lastPressed: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusout',
    (event) => {
      if (event.target instanceof HTMLElement) lastBlurred = event.target;
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      lastPressed =
        event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSABLE) : null;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    () => {
      lastPressed = null;
    },
    true,
  );
}

/** The pressed control, when focus only reached one of its ancestors (WebKit). */
function pressedWithin(candidate: Element | null): HTMLElement | null {
  const pressed = lastPressed;
  if (!pressed?.isConnected || pressed === candidate) return null;
  // An option of an active-descendant list (Ctrl K, All results) cannot take
  // focus: the list that holds focus is the opener then.
  if (!pressed.matches(FOCUSABLE)) return null;
  if (!candidate || candidate === document.body || candidate.contains(pressed)) return pressed;
  return null;
}

function focusMovedElsewhere(closingContainer: EventTarget | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return false;
  if (closingContainer instanceof Node && closingContainer.contains(active)) return false;
  return true;
}

/**
 * Radix modal content returns focus only to its `Dialog.Trigger`. The palette,
 * shortcuts, settings and other dialogs opened by a shortcut or a controlled
 * `open` have none, so closing them dropped focus on the page. This returns
 * focus to whatever had it when the dialog opened, while that is still on the
 * page; a consumer's own `onCloseAutoFocus` that prevents default still wins.
 * If another overlay or control already claimed focus while the modal closed
 * (for example Settings -> Manage agents opening the machines popover), leave
 * focus there and prevent Radix's fallback from pulling it back.
 */
export function useModalFocusReturn<T extends HTMLElement>({
  ref,
  onCloseAutoFocus,
}: {
  ref?: React.Ref<T>;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const inPractice = usePracticeLayer();
  const opener = React.useRef<HTMLElement | null>(null);
  const attached = React.useRef<{ node: T; cleanup?: () => void } | null>(null);
  return {
    // Record the opener as the content attaches: some dialogs focus their own field in an
    // effect, before Radix's open-auto-focus event; then the element that just lost focus opened it.
    ref: React.useCallback(
      (node: T | null) => {
        if (!node) {
          const previous = attached.current;
          attached.current = null;
          if (previous) setModalOpen(previous.node, false);
          if (previous?.cleanup) previous.cleanup();
          else if (typeof ref === 'function') ref(null);
          else if (ref) ref.current = null;
          return;
        }
        const active = document.activeElement;
        let candidate: Element | null = active && node.contains(active) ? lastBlurred : active;
        const pressed = pressedWithin(candidate);
        if (pressed && !node.contains(pressed)) candidate = pressed;
        // A menu item that opened the dialog is about to unmount: return to the
        // trigger of its outermost menu (a submenu is labelled by its sub-trigger).
        let menu = candidate instanceof Element ? candidate.closest('[role=menu]') : null;
        while (menu) {
          const trigger = document.getElementById(menu.getAttribute('aria-labelledby') ?? '');
          if (!trigger) break;
          candidate = trigger;
          menu = trigger.closest('[role=menu]');
        }
        if (
          candidate instanceof HTMLElement &&
          candidate !== document.body &&
          !node.contains(candidate)
        ) {
          opener.current = candidate;
        }
        let cleanup: (() => void) | undefined;
        if (typeof ref === 'function') cleanup = ref(node) ?? undefined;
        else if (ref) ref.current = node;
        attached.current = { node, cleanup };
        setModalOpen(node, true, inPractice);
      },
      [ref, inPractice],
    ),
    onCloseAutoFocus: React.useCallback(
      (event: Event) => {
        onCloseAutoFocus?.(event);
        const target = opener.current;
        opener.current = null;
        if (event.defaultPrevented) return;
        if (focusMovedElsewhere(event.currentTarget)) {
          event.preventDefault();
          return;
        }
        if (!target?.isConnected) return;
        event.preventDefault();
        target.focus({ preventScroll: true });
      },
      [onCloseAutoFocus],
    ),
  };
}
