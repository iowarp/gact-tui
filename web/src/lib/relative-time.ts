import { formatDuration } from '@/lib/format';
import { formatLocale } from '@/lib/locale-format';
import { t } from '@lingui/core/macro';

interface RelativeFormatters {
  locale: string;
  weekday: Intl.DateTimeFormat;
  monthDay: Intl.DateTimeFormat;
  monthDayYear: Intl.DateTimeFormat;
}

let cachedFormatters: RelativeFormatters | undefined;

function getFormatters(): RelativeFormatters {
  const locale = formatLocale();
  if (cachedFormatters && cachedFormatters.locale === locale) {
    return cachedFormatters;
  }
  cachedFormatters = {
    locale,
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
    monthDay: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
    monthDayYear: new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      year: '2-digit',
    }),
  };
  return cachedFormatters;
}

function toDate(timestamp: string | Date): Date | undefined {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function calendarDaysBetween(now: Date, earlier: Date): number {
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(earlier)) / 86_400_000);
}

/**
 * Shared compact relative age ("Now", "4m", "10h", "Tue", "Mar 3", "Mar 3, 25").
 * Always rounds down (Math.floor) so file cards, sidebar timestamps, lineage nodes,
 * and waiting run rows agree on the same moment.
 */
export function formatCompactRelativeTime(
  timestamp: string | Date,
  nowMs: number = Date.now(),
): string {
  const time = toDate(timestamp);
  if (!time) return '—';
  const now = new Date(nowMs);
  const elapsedMinutes = Math.max(0, Math.floor((now.getTime() - time.getTime()) / 60_000));
  if (elapsedMinutes < 1) return t`Now`;
  if (elapsedMinutes < 60) return formatDuration(elapsedMinutes * 60_000, 'compact');

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return formatDuration(elapsedHours * 3_600_000, 'compact');

  const { weekday, monthDay, monthDayYear } = getFormatters();
  if (calendarDaysBetween(now, time) < 7) return weekday.format(time);
  if (time.getFullYear() === now.getFullYear()) return monthDay.format(time);
  return monthDayYear.format(time);
}

/**
 * Shared "ago" relative age ("now", "4m ago", "10h ago", "Tue", "Mar 3").
 * Uses the same floor-based minute/hour bucketing as formatCompactRelativeTime.
 */
export function formatRelativeTimeAgo(
  timestamp: string | Date,
  nowMs: number = Date.now(),
): string {
  const time = toDate(timestamp);
  if (!time) return '—';
  const now = new Date(nowMs);
  const minutes = Math.max(0, Math.floor((now.getTime() - time.getTime()) / 60_000));
  if (minutes < 1) return t`now`;
  if (minutes < 60) return t`${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t`${hours}h ago`;

  const { weekday, monthDay } = getFormatters();
  if (calendarDaysBetween(now, time) < 7) return weekday.format(time);
  return monthDay.format(time);
}
