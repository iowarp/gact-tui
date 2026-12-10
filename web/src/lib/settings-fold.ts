/**
 * Notes and ⓘ hints stay with their label in the Settings window at every width:
 * a stacked row only moves its control under the label (V's gap audit, spec 16
 * step 1). Dialogs drop theirs once they become a bottom sheet below 600 px.
 */
export const NARROW_HIDDEN = 'max-[599px]:in-data-[slot=dialog-frame-body]:hidden';

/**
 * Every Settings page shares the window's content width with no 60% column choke.
 * Controls inside each `SettingsRow` stay aligned and proportionally sized while
 * rows, lists and save bars span the full shared content width.
 */
export const SETTINGS_COLUMN = 'w-full';

/**
 * A one-line `StateView size="row"` in a settings body: below 600 px (window or
 * sheet) it grows and wraps its sentence rather than cutting it off.
 */
export const ROW_STATE_WRAP =
  'max-[599px]:h-auto max-[599px]:min-h-7 max-[599px]:py-1 max-[599px]:whitespace-normal max-[599px]:[&>span>span]:whitespace-normal max-[599px]:[&>span>span]:[word-break:auto-phrase] max-[599px]:[&>span>span]:[line-break:strict]';
