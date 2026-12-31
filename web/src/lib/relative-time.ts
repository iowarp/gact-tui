import { useSyncExternalStore } from 'react';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatLocale } from '@clio/view-kit/react/locale-format';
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
 * and every Runs row (Needs you, Recent, Earlier) agree on the same moment and cross
 * the 24-hour boundary the same way.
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

// One coarse clock for every compact label: it ticks only while one is mounted.
const CLOCK_TICK_MS = 30_000;
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;
let clockAt = Date.now();

function clockNow(): number {
  return clockTimer === undefined ? Date.now() : clockAt;
}

function subscribeClock(listener: () => void): () => void {
  clockListeners.add(listener);
  if (clockTimer === undefined) {
    clockAt = Date.now();
    clockTimer = setInterval(() => {
      clockAt = Date.now();
      for (const notify of clockListeners) notify();
    }, CLOCK_TICK_MS);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== undefined) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

/**
 * Subscribes to the shared coarse clock and returns the compact relative age
 * ("Now", "4m", "10h", "Tue", "Mar 3"), re-rendering only when the text changes.
 */
export function useCompactRelativeTime(timestamp: string | Date | undefined): string {
  return useSyncExternalStore(subscribeClock, () =>
    timestamp ? formatCompactRelativeTime(timestamp, clockNow()) : '—',
  );
}
