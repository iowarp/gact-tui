import { plural, t } from '@lingui/core/macro';
import { DATA_SCALE_EXEMPTION } from '@/theme/data-scales';
import { MAX_LEGEND_CATEGORIES, overlayCategoryToken } from './raster-overlay';

/**
 * The overlay's legend: each category drawn in the current plane as a swatch with its
 * value beside it, so no category is told by colour alone. When the overlay is not on
 * the grid, the reason is written here instead.
 */
export function RasterOverlayLegend({
  variable,
  categories,
  opacity,
  unavailable,
}: {
  variable: string;
  /** Distinct categories drawn in the current plane, ascending. */
  categories: readonly number[];
  opacity: number;
  /** Why the overlay is not drawn; the grid is shown without it. */
  unavailable?: string;
}) {
  if (unavailable) {
    return (
      <p
        className="mt-2 text-xs text-destructive"
        data-slot="a2ui-raster-overlay-unavailable"
        role="status"
      >
        {t`Overlay ${variable} is not shown: ${unavailable}`}
      </p>
    );
  }
  const shown = categories.slice(0, MAX_LEGEND_CATEGORIES);
  const hidden = categories.length - shown.length;
  const percent = Math.round(opacity * 100);
  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      data-slot="a2ui-raster-overlay-legend"
    >
      <span className="font-medium text-foreground">
        {t`Overlay ${variable} at ${percent}% opacity`}
      </span>
      {shown.length ? (
        <ul aria-label={t`Overlay categories in this view`} className="contents">
          {shown.map((category) => (
            <li className="flex items-center gap-1 tabular-nums" key={category}>
              <span
                aria-hidden="true"
                className="size-3 shrink-0 rounded-sm border border-border"
                style={{ backgroundColor: `var(--${overlayCategoryToken(category)})` }}
                {...DATA_SCALE_EXEMPTION}
              />
              {category}
            </li>
          ))}
        </ul>
      ) : (
        <span>{t`No overlay categories in this view`}</span>
      )}
      {hidden > 0 ? (
        <span>
          {plural(hidden, { one: 'and # more category', other: 'and # more categories' })}
        </span>
      ) : null}
    </div>
  );
}
