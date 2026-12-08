import { describe, expect, it } from 'vitest';
import { numberSliderSchema } from './a2ui-slider-catalog';
import { effectiveStep, snapToStep, stepDecimals } from './number-slider-values';

const DENSITY = { min: 0, max: 1, step: 0.01 };

describe('number slider values', () => {
  it('snaps to the step grid from min and clamps to the range', () => {
    expect(snapToStep(0.304, DENSITY)).toBe(0.3);
    expect(snapToStep(0.306, DENSITY)).toBe(0.31);
    expect(snapToStep(1.7, DENSITY)).toBe(1);
    expect(snapToStep(-3, DENSITY)).toBe(0);
    expect(snapToStep(7, { min: 1, max: 20, step: 5 })).toBe(6);
  });

  it('shows as many decimals as the step implies', () => {
    expect(stepDecimals(0.01)).toBe(2);
    expect(stepDecimals(5)).toBe(0);
    expect(stepDecimals(1e-7)).toBe(7);
  });

  it('falls back to a hundredth of the range without a usable step', () => {
    expect(effectiveStep({ min: 0, max: 1 })).toBe(0.01);
    expect(effectiveStep({ min: 0, max: 1, step: 0 })).toBe(0.01);
    expect(effectiveStep({ min: 5, max: 5 })).toBe(1);
  });
});

describe('clio.slider.v1 adapter schema', () => {
  it('requires min and max and accepts a bound value', () => {
    expect(
      numberSliderSchema.safeParse({
        label: 'Density threshold',
        value: { path: '/iso' },
        ...DENSITY,
      }).success,
    ).toBe(true);
    expect(numberSliderSchema.safeParse({ label: 'x', value: 1, max: 2 }).success).toBe(false);
    expect(
      numberSliderSchema.safeParse({ label: 'x', value: 1, min: 0, max: 2, step: '0.1' }).success,
    ).toBe(false);
  });
});
