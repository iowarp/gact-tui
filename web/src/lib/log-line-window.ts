/**
 * A contiguous byte window `[start, end)` of a growing text log, kept as its whole
 * lines. The window grows a chunk at a time in either direction, so a log of any
 * size is read only where the person looks while every byte stays reachable.
 *
 * Lines are split on the newline byte before decoding: in UTF-8 that byte never
 * occurs inside a character, so a chunk edge can't break a decoded line.
 */
export interface LogLineWindow {
  start: number;
  end: number;
  /** Complete lines between the window's first and last newline. */
  lines: string[];
  /** Bytes before the first newline: a whole line only when `start` is 0. */
  lead: Uint8Array;
  /** Bytes after the last newline: a whole line only at the log's end. */
  trail: Uint8Array;
  /** The window holds at least one newline (otherwise all its bytes are in `lead`). */
  broken: boolean;
}

const NEWLINE = 0x0a;
const EMPTY = new Uint8Array(0);
const decoder = new TextDecoder();

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  if (!first.length) return second;
  if (!second.length) return first;
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first, 0);
  joined.set(second, first.length);
  return joined;
}

function segments(bytes: Uint8Array): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let from = 0;
  for (let at = bytes.indexOf(NEWLINE); at >= 0; at = bytes.indexOf(NEWLINE, from)) {
    parts.push(bytes.subarray(from, at));
    from = at + 1;
  }
  parts.push(bytes.subarray(from));
  return parts;
}

function decodeLine(bytes: Uint8Array): string {
  const text = decoder.decode(bytes);
  return text.endsWith('\r') ? text.slice(0, -1) : text;
}

export function emptyLogWindow(at: number): LogLineWindow {
  return { start: at, end: at, lines: [], lead: EMPTY, trail: EMPTY, broken: false };
}

/** The bytes just before the window, joined on. */
export function prependLog(window: LogLineWindow, bytes: Uint8Array): LogLineWindow {
  const start = window.start - bytes.length;
  const parts = segments(concat(bytes, window.lead));
  if (parts.length === 1) return { ...window, start, lead: parts[0]! };
  const lead = parts.shift()!;
  if (!window.broken) {
    // The old lead held no newline, so it was the whole window: the last part is its trail.
    const trail = parts.pop()!;
    return { start, end: window.end, lines: parts.map(decodeLine), lead, trail, broken: true };
  }
  return { ...window, start, lines: [...parts.map(decodeLine), ...window.lines], lead };
}
/** The bytes just after the window joined on. */
export function appendLog(window: LogLineWindow, bytes: Uint8Array): LogLineWindow {
  const end = window.end + bytes.length;
  if (!window.broken) {
    const parts = segments(concat(window.lead, bytes));
    if (parts.length === 1) return { ...window, end, lead: parts[0]! };
    const lead = parts.shift()!;
    const trail = parts.pop()!;
    return { start: window.start, end, lines: parts.map(decodeLine), lead, trail, broken: true };
  }
  const parts = segments(concat(window.trail, bytes));
  const trail = parts.pop()!;
  return {
    ...window,
    end,
    lines: parts.length ? [...window.lines, ...parts.map(decodeLine)] : window.lines,
    trail,
  };
}

/** The lines a person can read: partial lines at a window edge wait for their other half. */
export function visibleLogLines(window: LogLineWindow, size: number): string[] {
  const atStart = window.start === 0;
  const atEnd = window.end >= size;
  if (!window.broken)
    return atStart && atEnd && window.lead.length ? [decodeLine(window.lead)] : [];
  const rows = window.lines.slice();
  if (atStart) rows.unshift(decodeLine(window.lead));
  if (atEnd && window.trail.length) rows.push(decodeLine(window.trail));
  return rows;
}
