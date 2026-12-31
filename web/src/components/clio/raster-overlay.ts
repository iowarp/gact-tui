import type { ArtifactRasterQueryResult } from '@clio/core/v3';
import { CATEGORY_TOKENS } from '@clio/view-kit/react/theme-tokens';
import { readThemeColor } from '@clio/view-kit/react/theme-values';
import { colormapRgb, type Colormap } from '@/theme/data-scales';

export type Rgb = readonly [number, number, number];
type Extent = readonly [number, number, number, number];

/** How strongly an overlay covers the grid when the component names no opacity. */
export const DEFAULT_OVERLAY_OPACITY = 0.5;
/** Legend entries shown before the rest are counted in words. */
export const MAX_LEGEND_CATEGORIES = 12;

/** The categories that are drawn: 0 and missing cells stay clear. */
function isDrawn(category: number | null | undefined): category is number {
  return category !== null && category !== undefined && category !== 0;
}

/** The distinct categories drawn in this plane, ascending. */
export function overlayCategories(values: readonly (number | null)[]): number[] {
  const present = new Set<number>();
  for (const value of values) if (isDrawn(value)) present.add(value);
  return [...present].sort((a, b) => a - b);
}

/**
 * The palette token of an integer category. By value, not by first use, so a category
 * keeps its colour across frames, pans and zooms however many the store holds;
 * neighbouring integers never share one.
 */
export function overlayCategoryToken(category: number): (typeof CATEGORY_TOKENS)[number] {
  const size = CATEGORY_TOKENS.length;
  return CATEGORY_TOKENS[(((Math.trunc(category) - 1) % size) + size) % size]!;
}

/** `#rrggbb` as channels. Theme colours reach a canvas already resolved to sRGB hex. */
export function hexRgb(color: string): Rgb | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color.trim());
  if (!match) return undefined;
  return [
    Number.parseInt(match[1]!, 16),
    Number.parseInt(match[2]!, 16),
    Number.parseInt(match[3]!, 16),
  ];
}

/** The active theme's colour for a category, for a canvas. */
export function overlayCategoryRgb(category: number): Rgb | undefined {
  return hexRgb(readThemeColor(overlayCategoryToken(category)));
}

export interface RasterOverlayPaint {
  values: readonly (number | null)[];
  /** 0..1; how much of each drawn cell is the category colour. */
  opacity: number;
  /** The category's colour; a cell whose colour is unknown keeps the grid's own. */
  colorOf: (category: number) => Rgb | undefined;
}

/**
 * Fill RGBA `pixels` (row-major, four bytes per cell) from a sampled grid: the colour
 * scale for each value, then the overlay's category colour blended over it. A cell with
 * no grid value is clear unless the overlay draws there, where it shows at the overlay's
 * opacity alone.
 */
export function paintRaster(
  pixels: Uint8ClampedArray,
  sample: Pick<ArtifactRasterQueryResult, 'values' | 'min' | 'max'>,
  map: Colormap,
  overlay?: RasterOverlayPaint,
): void {
  const low = sample.min ?? 0;
  const span = Math.max((sample.max ?? 1) - low, Number.EPSILON);
  const opacity = overlay ? Math.max(0, Math.min(1, overlay.opacity)) : 0;
  const colors = new Map<number, Rgb | undefined>();
  const colorOf = (category: number) => {
    if (!colors.has(category)) colors.set(category, overlay!.colorOf(category));
    return colors.get(category);
  };
  for (let index = 0; index < sample.values.length; index += 1) {
    const offset = index * 4;
    const value = sample.values[index] ?? null;
    const category = overlay?.values[index];
    const tint = isDrawn(category) && opacity > 0 ? colorOf(category) : undefined;
    if (value === null) {
      pixels[offset] = tint?.[0] ?? 0;
      pixels[offset + 1] = tint?.[1] ?? 0;
      pixels[offset + 2] = tint?.[2] ?? 0;
      pixels[offset + 3] = tint ? Math.round(opacity * 255) : 0;
      continue;
    }
    const base = colormapRgb(map, (value - low) / span);
    for (let channel = 0; channel < 3; channel += 1) {
      pixels[offset + channel] = tint
        ? Math.round(base[channel]! * (1 - opacity) + tint[channel]! * opacity)
        : base[channel]!;
    }
    pixels[offset + 3] = 255;
  }
}

/**
 * The sampled cells as CSV, one row per cell that has a grid value, limited to
 * `selected` when a region is selected. With an overlay each row also carries its
 * category (empty where the overlay has none).
 */
export function rasterCsv(
  sample: Pick<ArtifactRasterQueryResult, 'width' | 'height' | 'extent' | 'values' | 'overlay'>,
  selected?: Extent,
): string {
  const overlay = sample.overlay?.values;
  const lines = [overlay ? 'x,y,value,overlay' : 'x,y,value'];
  const [left, top, right, bottom] = sample.extent;
  for (let y = 0; y < sample.height; y += 1)
    for (let x = 0; x < sample.width; x += 1) {
      const index = y * sample.width + x;
      const value = sample.values[index];
      if (value === null || value === undefined) continue;
      const worldX = left + ((x + 0.5) / sample.width) * (right - left);
      const worldY = top + ((y + 0.5) / sample.height) * (bottom - top);
      if (
        selected &&
        (worldX < selected[0] ||
          worldX > selected[2] ||
          (worldY - selected[1]) * (selected[3] - selected[1]) < 0 ||
          (worldY - selected[3]) * (selected[3] - selected[1]) > 0)
      )
        continue;
      lines.push(
        overlay
          ? `${worldX},${worldY},${value},${overlay[index] ?? ''}`
          : `${worldX},${worldY},${value}`,
      );
    }
  return lines.join('\n');
}
