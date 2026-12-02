import { expect, it } from 'vitest';
import { dateTimeFieldValue } from './a2ui-date-time-input';

it('converts UTC and offset timestamps into the displayed local zone, preserving wall-only and time-only values', () => {
  const instant = new Date('2026-10-20T12:00:00Z');
  const wall = new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
  expect(dateTimeFieldValue('2026-10-20T12:00:00Z', true, true)).toBe(wall);
  expect(dateTimeFieldValue('2026-10-20T14:00:00+02:00', true, true)).toBe(wall);
  expect(dateTimeFieldValue('2026-10-20T09:00', true, true)).toBe('2026-10-20T09:00');
  expect(dateTimeFieldValue('14:35:10', false, true)).toBe('14:35:10');
  expect(dateTimeFieldValue('2004-01-10', true, false)).toBe('2004-01-10');
});
