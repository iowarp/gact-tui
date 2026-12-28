import type { ScienceLog } from '@clio/core/v3';

/**
 * Metadata carried on line 1 of a compiled study report (`studies/<study>/report.md`):
 * `<!-- clio-study-report: {"study": "...", "version": 1, "entries_at_write": 31, ...} -->`
 */
export interface StudyReportHeader {
  study?: string;
  version?: number;
  entriesAtWrite?: number;
  lastEntryId?: string;
  writtenAt?: string;
}

export interface StudyReportStaleness {
  /** Number of entries known to have been added since this report was written. */
  newerEntries: number;
}

export interface ParsedStudyReport {
  meta: StudyReportHeader;
  /** Markdown content with the leading machine-readable header comment removed. */
  body: string;
}

const REPORT_HEADER = /^\uFEFF?<!--\s*clio-study-report:\s*(\{[\s\S]*?\})\s*-->(?:\r?\n)?/u;

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Detect and strip a study report's leading metadata comment, or return `undefined`. */
export function parseStudyReportHeader(content: string): ParsedStudyReport | undefined {
  const match = REPORT_HEADER.exec(content);
  if (!match) return undefined;
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const row = parsed as Record<string, unknown>;
    return {
      meta: {
        study: nonEmptyString(row.study),
        version: positiveInt(row.version),
        entriesAtWrite: positiveInt(row.entries_at_write),
        lastEntryId: nonEmptyString(row.last_entry_id),
        writtenAt: nonEmptyString(row.written_at),
      },
      body: content.slice(match[0].length),
    };
  } catch {
    return undefined;
  }
}

/**
 * Determine whether an opened study report is out of date against the session's
 * live science log, or `undefined` when it is current or belongs to another study.
 */
export function studyReportStaleness(
  meta: StudyReportHeader,
  log: ScienceLog | undefined,
): StudyReportStaleness | undefined {
  if (!log?.in_study) return undefined;
  if (meta.study && log.study && log.study !== meta.study) return undefined;

  const report = log.report;
  const matchingReport =
    report &&
    (meta.version === undefined || report.version == null || report.version === meta.version)
      ? report
      : undefined;
  const serverOutOfDate = Boolean(matchingReport?.out_of_date);
  const serverCount =
    serverOutOfDate && matchingReport && matchingReport.newer_entries > 0
      ? matchingReport.newer_entries
      : 0;
  const localCount =
    meta.entriesAtWrite !== undefined ? Math.max(0, log.entries.length - meta.entriesAtWrite) : 0;
  const newerEntries = Math.max(serverCount, localCount);
  if (!serverOutOfDate && newerEntries <= 0) return undefined;
  return { newerEntries };
}
