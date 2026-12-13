/**
 * A live tutorial runs on the real page it teaches. When that page lives in a
 * window (Settings), the window hosts the tutorial instead of covering it.
 */
export const LIVE_TUTORIAL_HOST = '[data-frame="window"]';

/** Marks an offer that starts its walkthrough on the page it was offered on. */
export const IN_PLACE_OFFER_CLASS = 'school-offer-in-place';

/**
 * Pressing the tour card, or an offer that starts in place, never dismisses the
 * dialog underneath: the walkthrough runs on that dialog.
 */
export function pressKeepsDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(`[data-tour-card], [data-sonner-toast].${IN_PLACE_OFFER_CLASS}`))
  );
}
