import type { ScheduledTurn } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { formatDateTime as formatLocaleDateTime } from '@/lib/locale-format';
import type { StatusTone } from './primitives/status-indicator';

function formatDisabledReason(reason?: string): string {
  if (!reason) return '';
  if (reason === 'user_stopped' || reason === 'user_paused') return '';
  return reason;
}

/** Tone, short label, and hover detail for a scheduled turn or Code job. */
export function scheduleStatus(
  schedule: Pick<ScheduledTurn, 'enabled' | 'disabled_reason' | 'last_error'>,
  readyTone: StatusTone = 'success',
): { tone: StatusTone; label: string; detail: string } {
  if (!schedule.enabled)
    return {
      tone: 'stopped',
      label: t`Paused`,
      detail: formatDisabledReason(schedule.disabled_reason),
    };
  if (schedule.last_error)
    return { tone: 'warning', label: t`Last run failed`, detail: schedule.last_error };
  return { tone: readyTone, label: t`Scheduled`, detail: '' };
}

export type ScheduleKind = 'once' | 'repeating';
export type RepeatPreset = 'daily' | 'weekdays' | 'weekly' | 'advanced';

export const weekdayLabels = [
  ['1', t`Monday`],
  ['2', t`Tuesday`],
  ['3', t`Wednesday`],
  ['4', t`Thursday`],
  ['5', t`Friday`],
  ['6', t`Saturday`],
  ['0', t`Sunday`],
] as const;

/** "Every Monday" for a cron day of week (`0` is Sunday); "Every week" for any other value. */
export function everyWeekday(weekday: string): string {
  switch (weekday) {
    case '1':
      return t`Every Monday`;
    case '2':
      return t`Every Tuesday`;
    case '3':
      return t`Every Wednesday`;
    case '4':
      return t`Every Thursday`;
    case '5':
      return t`Every Friday`;
    case '6':
      return t`Every Saturday`;
    case '0':
      return t`Every Sunday`;
    default:
      return t`Every week`;
  }
}

/** `YYYY-MM-DDTHH:MM` in local wall time, the value the date-time field edits. */
export function toLocalInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function defaultOnceAt() {
  return toLocalInput(new Date(Date.now() + 60 * 60 * 1000));
}

/**
 * Locale-aware date and time shared with the schedule dialog and run details.
 * `short` drops the year, as a compact row does.
 */
export function formatDateTime(value: string, timezone?: string, short = false) {
  if (!value) return t`Not scheduled`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t`Unavailable`;
  return formatLocaleDateTime(date, { timezone, short });
}

export function buildCron(preset: RepeatPreset, time: string, weekday: string, custom: string) {
  if (preset === 'advanced') return custom.trim();
  const [hour = '9', minute = '0'] = time.split(':');
  if (preset === 'weekdays') return `${Number(minute)} ${Number(hour)} * * 1-5`;
  if (preset === 'weekly') return `${Number(minute)} ${Number(hour)} * * ${weekday}`;
  return `${Number(minute)} ${Number(hour)} * * *`;
}

const pad = (value: string) => value.padStart(2, '0');

/** A five-part expression read back into the dialog's presets. */
export function parseCron(cron: string): {
  preset: RepeatPreset;
  time: string;
  weekday: string;
} {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/u.exec(cron.trim());
  if (!match) return { preset: 'advanced', time: '09:00', weekday: '1' };
  const [, minute = '0', hour = '9', day = '*'] = match;
  const time = `${pad(hour)}:${pad(minute)}`;
  if (day === '*') return { preset: 'daily', time, weekday: '1' };
  if (day === '1-5') return { preset: 'weekdays', time, weekday: '1' };
  return { preset: 'weekly', time, weekday: day };
}
