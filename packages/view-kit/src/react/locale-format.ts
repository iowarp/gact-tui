import { t } from '@lingui/core/macro';
import { i18n } from '@/i18n/instance';

/** The interface language as a BCP 47 tag `Intl` accepts (the pseudo-locale reads as English). */
export function formatLocale(): string {
  return i18n.locale === 'pseudo' ? 'en' : i18n.locale;
}

function joinItem(list: string, item: string, last: boolean): string {
  return last
    ? t({ message: `${list} and ${item}`, comment: 'A short list, its last item' })
    : t({ message: `${list}, ${item}`, comment: 'A short list, one more item' });
}

/**
 * A short list in the interface language: "a, b, c" (Japanese "a、b、c"), or with
 * `and`, "a, b and c". `Intl.ListFormat` unit lists join Japanese with spaces, so
 * the separators are messages.
 */
export function formatList(items: readonly string[], options: { and?: boolean } = {}): string {
  return items.length
    ? items.reduce((list, item, index) =>
        joinItem(list, item, Boolean(options.and) && index === items.length - 1),
      )
    : '';
}

/** What `formatList` puts before an item, for lists of styled parts. */
export function listSeparator(options: { last?: boolean } = {}): string {
  return joinItem('', '', Boolean(options.last));
}

/**
 * The gap between two sentences rendered side by side: a space, except in
 * Japanese and Chinese, where "。" ends a sentence without one.
 */
export function sentenceGap(): string {
  return /^(ja|zh)\b/u.test(formatLocale()) ? '' : ' ';
}

/**
 * Cached Intl formatters for per-row hot paths. `Date#toLocale*String` and
 * `Number#toLocaleString` build a new formatter on every call, which costs a
 * long transcript tens of milliseconds per page. They format in the interface
 * language, which cannot change without a reload.
 */
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<number, Intl.NumberFormat>();

function dateFormat(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(formatLocale(), options);
    dateFormats.set(key, format);
  }
  return format;
}

/** Clock time without a leading zero in 12-hour locales (e.g. "4:00 AM", matching `formatDateTime`). */
export function formatClockTime(value: string | number | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t`Invalid Date`;
  return dateFormat('clock', { hour: 'numeric', minute: '2-digit' }).format(date);
}

function sameCalendarYear(date: Date, timezone?: string): boolean {
  try {
    const formatter = dateFormat(`year:${timezone ?? 'local'}`, {
      year: 'numeric',
      ...(timezone ? { timeZone: timezone } : {}),
    });
    return formatter.format(date) === formatter.format(new Date());
  } catch {
    return date.getFullYear() === new Date().getFullYear();
  }
}

/**
 * One locale-aware date and time formatter shared across schedules, dialogs,
 * and run details so dates and clocks stay consistent in the active language.
 * Omits the year whenever the date falls in the current calendar year.
 */
export function formatDateTime(
  value: string | number | Date,
  options?: { timezone?: string; short?: boolean },
): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t`Invalid Date`;
  const timezone = options?.timezone?.trim() || undefined;
  const omitYear = Boolean(options?.short) || sameCalendarYear(date, timezone);
  const baseOptions: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    ...(omitYear ? {} : { year: 'numeric' as const }),
    hour: 'numeric',
    minute: '2-digit',
  };
  const key = `date-time:${omitYear ? 'short' : 'full'}:${timezone ?? 'local'}`;
  try {
    return dateFormat(
      key,
      timezone ? { ...baseOptions, timeZone: timezone } : baseOptions,
    ).format(date);
  } catch {
    return dateFormat(`date-time:${omitYear ? 'short' : 'full'}:local`, baseOptions).format(date);
  }
}

/** Same as `value.toLocaleString(undefined, { maximumFractionDigits })`. */
export function formatNumber(value: number, maximumFractionDigits = 3): string {
  let format = numberFormats.get(maximumFractionDigits);
  if (!format) {
    format = new Intl.NumberFormat(formatLocale(), { maximumFractionDigits });
    numberFormats.set(maximumFractionDigits, format);
  }
  return format.format(value);
}
