/**
 * Below 600 px a dialog is a full-width bottom sheet (DialogFrame). Dialogs
 * that cannot use the frame yet put these on their content, with
 * `DialogSheetHandle` first, so every sheet is the same one.
 */
export const DIALOG_SHEET_CLASS =
  'max-[599px]:top-auto max-[599px]:bottom-0 max-[599px]:left-0 max-[599px]:max-h-[calc(100dvh-var(--app-banner-offset,0px)-0.75rem)] max-[599px]:w-full max-[599px]:max-w-full max-[599px]:translate-x-0 max-[599px]:translate-y-0 max-[599px]:rounded-t-[14px] max-[599px]:rounded-b-none';

/**
 * Spec connect-infrastructure "Dialogs … Under 600 px, full window": the same
 * full-window frame the Connect dialog (DialogFrame's browser frame) uses.
 * Pickers stay bottom sheets ({@link DIALOG_SHEET_CLASS}).
 */
export const DIALOG_FULL_WINDOW_CLASS =
  'max-[599px]:inset-x-0 max-[599px]:top-[var(--app-banner-offset,0px)] max-[599px]:bottom-0 max-[599px]:h-[calc(100dvh-var(--app-banner-offset,0px))] max-[599px]:max-h-none max-[599px]:w-full max-[599px]:max-w-full max-[599px]:translate-x-0 max-[599px]:translate-y-0 max-[599px]:rounded-none';

/**
 * {@link DIALOG_FULL_WINDOW_CLASS} as a column, so a body marked
 * `max-[599px]:flex-1` takes the height and the buttons sit at the bottom.
 * DialogFrame's and ConnectFrame's `narrow="window"` use it.
 */
export const DIALOG_FULL_WINDOW_LAYOUT = `${DIALOG_FULL_WINDOW_CLASS} max-[599px]:flex max-[599px]:flex-col`;
