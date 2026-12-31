import { createContext, type Ref, type RefObject, useCallback, useLayoutEffect } from 'react';

/**
 * Whether a modal menu blocks the page behind it. A surface that shows menus inside a larger
 * page (a CLIO School practice) sets it to false.
 */
export const MenusBlockPage = createContext(true);

/**
 * Transparent cover in the overlay host just below a modal menu, select or
 * popover. It replaces Radix's body pointer-events lock (see
 * holdModalBodyPointerEvents): an outside press lands here, dismisses the layer
 * and never reaches the page control underneath. Layers stack at 110, dialogs
 * at 100, so the shield also covers a dialog that opened the layer.
 *
 * Mounted as a plain DOM node, outside the React tree. A React child of the
 * layer would count as a descendant of whatever rendered the layer, so moving
 * from that component onto the shield would never fire its `onPointerLeave`:
 * a hover preview (the collapsed sidebar) would stay open behind the menu.
 * The body lock sent the pointer to `<html>`, which React sees as outside.
 */
export function ModalShield({ container }: { container?: HTMLElement | null }) {
  useLayoutEffect(() => {
    const shield = document.createElement('div');
    shield.setAttribute('aria-hidden', 'true');
    shield.dataset.slot = 'modal-shield';
    shield.className = 'pointer-events-auto fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 z-105';
    (container ?? document.body).append(shield);
    return () => shield.remove();
  }, [container]);
  return null;
}

/**
 * Close focus for a shielded layer. Radix runs these layers non-modal, so a
 * press on the shield counts as an outside interaction and Radix leaves focus
 * on `<body>`. Return it to the layer's trigger, as Radix's modal mode did.
 * The caller's handler runs first and can prevent this; focus that already
 * moved somewhere real while the layer faded out (a dialog the layer opened, a press into
 * a plugin's page) stays there: Radix would take it back to the trigger, and a page that
 * loses the focus closes the menu the person has just opened in it.
 */
export function useShieldFocusReturn(
  shielded: boolean,
  trigger: RefObject<HTMLElement | null>,
  onCloseAutoFocus: ((event: Event) => void) | undefined,
) {
  const close = useCallback(
    (event: Event) => {
      onCloseAutoFocus?.(event);
      const target = trigger.current;
      if (event.defaultPrevented || !target?.isConnected) return;
      const active = document.activeElement;
      if (active && active !== document.body) {
        event.preventDefault();
        return;
      }
      target.focus({ preventScroll: true });
    },
    [onCloseAutoFocus, trigger],
  );
  return shielded ? close : onCloseAutoFocus;
}

/**
 * Focus leaving a shielded layer doesn't dismiss it, as in Radix's modal mode.
 * Non-modal Radix closes on any focus outside, so a focus blip to `<body>`
 * (opening a submenu, an item that re-renders) would shut the whole menu.
 * Outside presses still dismiss through the shield.
 */
export function useShieldFocusOutside<E extends Event>(
  shielded: boolean,
  onFocusOutside: ((event: E) => void) | undefined,
) {
  const keep = useCallback(
    (event: E) => {
      onFocusOutside?.(event);
      event.preventDefault();
    },
    [onFocusOutside],
  );
  return shielded ? keep : onFocusOutside;
}

/** Points `trigger` at the element while also forwarding the caller's ref. */
export function useTriggerRef<T extends HTMLElement>(
  trigger: RefObject<HTMLElement | null>,
  ref: Ref<T> | undefined,
) {
  return useCallback(
    (element: T | null) => {
      // oxlint-disable-next-line react/immutability -- a ref the caller holds
      trigger.current = element;
      if (typeof ref === 'function') return ref(element);
      // oxlint-disable-next-line react/immutability -- a ref the caller holds
      if (ref) ref.current = element;
    },
    [trigger, ref],
  );
}
