import { describe, expect, it } from 'vitest';
import { colormapRgb } from '@clio/view-kit/a2ui/data-scales';
import {
  hexRgb,
  overlayCategories,
  overlayCategoryToken,
  paintRaster,
  rasterCsv,
  type Rgb,
} from '@clio/view-kit/a2ui/raster-overlay';

const RED: Rgb = [255, 0, 0];
const BLUE: Rgb = [0, 0, 255];
const colorOf = (category: number) => (category === 1 ? RED : category === 2 ? BLUE : undefined);
const cell = (pixels: Uint8ClampedArray, index: number) => [
  ...pixels.slice(index * 4, index * 4 + 4),
];

describe('paintRaster', () => {
  const sample = { values: [0, 10, null, null, 5], min: 0, max: 10 };

  it('draws the colour scale alone when there is no overlay', () => {
    const pixels = new Uint8ClampedArray(sample.values.length * 4);
    paintRaster(pixels, sample, 'grayscale');
    expect(cell(pixels, 0)).toEqual([...colormapRgb('grayscale', 0), 255]);
    expect(cell(pixels, 1)).toEqual([...colormapRgb('grayscale', 1), 255]);
    expect(cell(pixels, 2)).toEqual([0, 0, 0, 0]);
  });

  it('blends each category over its cell and leaves 0 and missing clear', () => {
    const pixels = new Uint8ClampedArray(sample.values.length * 4);
    paintRaster(pixels, sample, 'grayscale', {
      values: [1, 0, 2, null, null],
      opacity: 0.5,
      colorOf,
    });
    const low = colormapRgb('grayscale', 0);
    const blended = low.map((channel, index) => Math.round(channel * 0.5 + RED[index]! * 0.5));
    expect(cell(pixels, 0)).toEqual([...blended, 255]);
    // Category 0 is the grid's own colour, untouched.
    expect(cell(pixels, 1)).toEqual([...colormapRgb('grayscale', 1), 255]);
    // No grid value under a category: the category alone, at the overlay's opacity.
    expect(cell(pixels, 2)).toEqual([0, 0, 255, 128]);
    // No grid value and no category: clear.
    expect(cell(pixels, 3)).toEqual([0, 0, 0, 0]);
    expect(cell(pixels, 4)).toEqual([...colormapRgb('grayscale', 0.5), 255]);
  });

  it('covers the cell at opacity 1 and changes nothing at opacity 0', () => {
    const covered = new Uint8ClampedArray(8);
    paintRaster(covered, { values: [0, 10], min: 0, max: 10 }, 'viridis', {
      values: [2, 2],
      opacity: 1,
      colorOf,
    });
    expect(cell(covered, 0)).toEqual([0, 0, 255, 255]);
    expect(cell(covered, 1)).toEqual([0, 0, 255, 255]);
    const plain = new Uint8ClampedArray(8);
    const clear = new Uint8ClampedArray(8);
    paintRaster(plain, { values: [0, null], min: 0, max: 10 }, 'viridis');
    paintRaster(clear, { values: [0, null], min: 0, max: 10 }, 'viridis', {
      values: [1, 1],
      opacity: 0,
      colorOf,
    });
    expect([...clear]).toEqual([...plain]);
  });

  it('keeps the grid colour for a category whose colour is unknown', () => {
    const pixels = new Uint8ClampedArray(4);
    paintRaster(pixels, { values: [10], min: 0, max: 10 }, 'grayscale', {
      values: [9],
      opacity: 0.5,
      colorOf,
    });
    expect(cell(pixels, 0)).toEqual([...colormapRgb('grayscale', 1), 255]);
  });
});

describe('overlay categories', () => {
  it('lists the distinct drawn categories in order, without 0 or missing', () => {
    expect(overlayCategories([3, 0, null, 1, 3, -2, 1])).toEqual([-2, 1, 3]);
    expect(overlayCategories([0, null])).toEqual([]);
  });

  it('gives a category the same palette token wherever it appears', () => {
    expect(overlayCategoryToken(1)).toBe('category-1');
    expect(overlayCategoryToken(2)).toBe('category-2');
    expect(overlayCategoryToken(13)).toBe('category-1');
    expect(overlayCategoryToken(-1)).toBe(overlayCategoryToken(11));
    expect(overlayCategoryToken(4096)).toBe(overlayCategoryToken(4096));
  });

  it('reads a resolved theme colour as channels', () => {
    expect(hexRgb('#0a10ff')).toEqual([10, 16, 255]);
    expect(hexRgb('var(--category-1)')).toBeUndefined();
  });
});

describe('rasterCsv', () => {
  const sample = {
    width: 2,
    height: 2,
    extent: [0, 0, 2, 2] as [number, number, number, number],
    values: [1, null, 3, 4],
  };

  it('keeps the three columns without an overlay', () => {
    expect(rasterCsv(sample)).toBe('x,y,value\n0.5,0.5,1\n0.5,1.5,3\n1.5,1.5,4');
  });

  it('adds the overlay column, empty where the overlay has no category', () => {
    const csv = rasterCsv({ ...sample, overlay: { variable: 'classes', values: [2, 5, null, 0] } });
    expect(csv).toBe('x,y,value,overlay\n0.5,0.5,1,2\n0.5,1.5,3,\n1.5,1.5,4,0');
  });

  it('limits the rows to a selected region', () => {
    const csv = rasterCsv(
      { ...sample, overlay: { variable: 'classes', values: [2, 5, 7, 0] } },
      [0, 1, 1, 2],
    );
    expect(csv).toBe('x,y,value,overlay\n0.5,1.5,3,7');
  });
});
