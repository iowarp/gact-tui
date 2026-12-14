/** The one opening delay of every hover hint in the app. */
export const TOOLTIP_DELAY_MS = 450;

/** Moving straight from one hint to the next shows it at once. */
export const TOOLTIP_SKIP_DELAY_MS = 300;

/**
 * The one hint look, shared by `TooltipContent` and the app-wide hint layer
 * (`data-hint` and cut text), so no hover hint reads differently.
 */
export const TOOLTIP_SURFACE_CLASS =
  'rounded-[5px] bg-tooltip px-2 py-[3px] text-label font-medium text-tooltip-foreground';

/** The gap between a hint and what it names (`TooltipContent`'s side offset). */
export const TOOLTIP_SIDE_OFFSET = 5;
