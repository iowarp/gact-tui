interface ParsedIsoTimestamp {
  epochSecMs: number;
  frac: string;
}

const ISO_DATETIME_WITH_SECONDS_RE =
  /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:([Zz])|([+-]\d{2}):?(\d{2}))?$/u;

function parseIsoTimestamp(value: string | undefined): ParsedIsoTimestamp | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATETIME_WITH_SECONDS_RE.exec(trimmed);
  if (isoMatch) {
    const normalizedTz = isoMatch[4]
      ? 'Z'
      : isoMatch[5] !== undefined && isoMatch[6] !== undefined
        ? `${isoMatch[5]}:${isoMatch[6]}`
        : '';
    const baseMs = Date.parse(`${isoMatch[1]}T${isoMatch[2]}${normalizedTz}`);
    if (!Number.isFinite(baseMs)) return null;
    return {
      epochSecMs: baseMs,
      frac: (isoMatch[3] ?? '').replace(/0+$/u, ''),
    };
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  const epochSecMs = Math.floor(parsedMs / 1000) * 1000;
  const subSecMs = parsedMs - epochSecMs;
  return {
    epochSecMs,
    frac: subSecMs === 0 ? '' : String(subSecMs).padStart(3, '0').replace(/0+$/u, ''),
  };
}

/**
 * Compares two ISO-8601 timestamps with sub-millisecond precision and timezone
 * normalization, returning `null` when either timestamp cannot be parsed.
 */
export function compareIsoTimestamps(
  a: string | undefined,
  b: string | undefined,
): -1 | 0 | 1 | null {
  const parsedA = parseIsoTimestamp(a);
  const parsedB = parseIsoTimestamp(b);
  if (parsedA === null || parsedB === null) return null;
  if (parsedA.epochSecMs !== parsedB.epochSecMs) {
    return parsedA.epochSecMs < parsedB.epochSecMs ? -1 : 1;
  }
  if (parsedA.frac === parsedB.frac) return 0;
  return parsedA.frac < parsedB.frac ? -1 : 1;
}
