import { ph, t } from '@lingui/core/macro';

/**
 * The length unit the CAD view reads in. Formats that declare length units (STEP,
 * IGES, 3MF) are normalised to millimetres on load and can toggle to inches; formats
 * that carry no units (STL, OBJ, PLY, etc.) stay ``'unitless'`` so the view never
 * invents a millimetre label.
 */
export type LengthUnit = 'mm' | 'in' | 'unitless';

export type StoredLengthUnit = 'mm' | 'in';

export const MM_PER_INCH = 25.4;

/** Whether a 3D file format declares its own length units (which the loader normalises to mm). */
export function formatHasDeclaredUnits(format: string): boolean {
  return format === 'step' || format === 'iges' || format === '3mf';
}

/** How many decimals a value gets: a size reads to the tenth, a measurement finer. */
export type LengthPrecision = 'size' | 'measure';

const DIGITS: Record<LengthUnit, Record<LengthPrecision, number>> = {
  mm: { size: 1, measure: 2 },
  in: { size: 2, measure: 3 },
  unitless: { size: 1, measure: 2 },
};

/** `value` in `unit`, as a number (only `'in'` converts from mm). */
export function lengthIn(value: number, unit: LengthUnit): number {
  return unit === 'in' ? value / MM_PER_INCH : value;
}

/** `value` in `unit` as digits only, never "-0.0". */
export function formatNumber(
  value: number,
  unit: LengthUnit,
  precision: LengthPrecision = 'measure',
): string {
  const digits = DIGITS[unit][precision];
  const text = lengthIn(value, unit).toFixed(digits);
  return /^-0\.?0*$/u.test(text) ? text.slice(1) : text;
}

/** A length with its unit: "12.35 mm", "0.486 in", or "12.35" when unitless. */
export function formatLength(
  value: number,
  unit: LengthUnit,
  precision: LengthPrecision = 'measure',
): string {
  const text = formatNumber(value, unit, precision);
  if (unit === 'unitless') return text;
  return unit === 'in' ? t`${ph({ value: text })} in` : t`${ph({ value: text })} mm`;
}

/** A box's extent along x, y and z: "63.0 × 20.0 × 24.0 mm" or "1.0 × 0.2 × 0.4" when unitless. */
export function formatBox(size: readonly [number, number, number], unit: LengthUnit): string {
  const [x, y, z] = size.map((value) => formatNumber(value, unit, 'size'));
  if (unit === 'unitless') return `${x} × ${y} × ${z}`;
  return unit === 'in'
    ? t`${ph({ x })} × ${ph({ y })} × ${ph({ z })} in`
    : t`${ph({ x })} × ${ph({ y })} × ${ph({ z })} mm`;
}

/** An angle in degrees, to a tenth. */
export function formatAngle(degrees: number): string {
  const value = degrees.toFixed(1);
  return t`${ph({ value })}°`;
}

const UNIT_KEY = 'clio.cad.unit';

/** The unit this browser last read models in (millimetres unless it chose inches). */
export function readLengthUnit(): StoredLengthUnit {
  try {
    return window.localStorage.getItem(UNIT_KEY) === 'in' ? 'in' : 'mm';
  } catch {
    return 'mm';
  }
}

/** Remember the unit for the next model; a browser that refuses storage just forgets. */
export function saveLengthUnit(unit: StoredLengthUnit): void {
  try {
    window.localStorage.setItem(UNIT_KEY, unit);
  } catch {
    // Private windows and blocked storage keep the unit for this view only.
  }
}
