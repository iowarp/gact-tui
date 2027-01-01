const fractionFormats = new Map<number, Intl.NumberFormat>();
let significantFormat: Intl.NumberFormat | undefined;

function fractionFormat(digits: number): Intl.NumberFormat {
  let format = fractionFormats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      maximumFractionDigits: digits,
      useGrouping: false,
    });
    fractionFormats.set(digits, format);
  }
  return format;
}

/** Binary noise adds at least this many digits to the decimal that was meant. */
const NOISE_DIGITS = 5;

function significantDigits(value: number): number {
  const digits = String(Math.abs(value)).replace(/e.*$/u, '').replace('.', '');
  return digits.replace(/^0+/u, '').length;
}

/** The display text of one data cell: short decimals, readable UTC timestamps. */
export function formatDataCell(value: unknown): string {
  if (value === undefined || value === null || value === '') return 'Unavailable';
  // CSV dynamic typing turns ISO text into Date; show it as the timestamp it was.
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? 'Unavailable' : formatDataCell(value.toISOString());
  if (typeof value === 'number' && Number.isFinite(value)) {
    // No thousands separators: a year, a station or an id is written in digits too, and
    // nothing in a data file says which columns are quantities. Counts CLIO makes itself
    // (rows, totals) are grouped where they are written.
    if (Number.isInteger(value)) return String(value);
    // CSV readers can expose binary float noise (for example -0.360000014
    // for a depth reported as -0.36). Keep the exact value in the cell title,
    // but display the short decimal when it is numerically indistinguishable and
    // leaves out a run of digits: 1958.3699 is not 1958.37.
    for (let digits = 0; digits <= 4; digits += 1) {
      const rounded = Number(value.toFixed(digits));
      if (
        Math.abs(value - rounded) <= Math.max(1e-7, Math.abs(value) * 1e-7) &&
        significantDigits(value) - significantDigits(rounded) >= NOISE_DIGITS
      ) {
        return fractionFormat(digits).format(rounded);
      }
    }
    significantFormat ??= new Intl.NumberFormat(undefined, {
      maximumSignificantDigits: 9,
      useGrouping: false,
    });
    return significantFormat.format(value);
  }
  if (typeof value === 'string') {
    const timestamp = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)$/u.exec(
      value,
    );
    if (timestamp) {
      const zone =
        timestamp[3] === 'Z' || timestamp[3] === '+00:00' || timestamp[3] === '-00:00'
          ? 'UTC'
          : `UTC${timestamp[3]}`;
      return `${timestamp[1]} ${timestamp[2]} ${zone}`;
    }
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** The exact stored text of one data cell, for its title; empty cells have none. */
export function exactDataCell(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
