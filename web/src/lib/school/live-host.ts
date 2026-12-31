/**
 * A live tutorial runs on the real page it teaches. When that page lives in a
 * window (Settings), the window hosts the tutorial instead of covering it.
 */
export const LIVE_TUTORIAL_HOST = '[data-frame="window"]';

/**
 * Marks an offer that starts its walkthrough on the page it was offered on. Pressing it, or
 * the tour card (`data-keeps-dialog`), never dismisses the dialog underneath: the
 * walkthrough runs on that dialog.
 */
export const IN_PLACE_OFFER_CLASS = 'keeps-dialog';
