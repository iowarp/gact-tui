import type { StructuredError, ToolSetting } from '@clio/core/v3';
import type { StatusTone } from './primitives/status-indicator';

export interface ToolTableSection {
  id: string;
  title: string;
  /** Faint words after the title, each its own part ("github server", "4 tools"). */
  meta?: string[];
  /** A count beside the title. */
  count?: number;
  /** Hover text for the title. */
  hint?: string;
  /** Names the group's bulk choices ("All read-only tools"). */
  bulkLabel: string;
  /** The same group in the middle of a sentence ("all hdf5 tools"). */
  bulkPhrase: string;
  tools: ToolSetting[];
  /** Plain-text technical details for a loaded section (e.g. live list vs tools.json diff). */
  technical?: string;
  /** Instead of tools: why there are none yet ("Not loaded yet"). */
  notice?: {
    text: string;
    status: string;
    tone: StatusTone;
    title?: string;
    /** Raw error type/code kept one click away under Technical details. */
    technical?: string;
    /** Primary recovery or setup action on the row (e.g. Connect in Extensions). */
    action?: {
      label: string;
      onClick: () => void;
    };
    /** A failed read offers Retry on its row, as every Settings error does. */
    retry?: () => void;
  };
  /** While its tools load: how many rows to hold space for, so the page doesn't jump. */
  reserveRows?: number;
}

/**
 * Formats a structured backend error `{ message, code, detail }` into a plain
 * primary sentence plus optional technical detail, without regex rewriting.
 */
export function formatStructuredError(
  error: StructuredError | null | undefined,
  fallback?: string,
): { text: string; technical?: string } {
  const message = error?.message?.trim();
  if (message) {
    const detail = error?.detail?.trim();
    const code = error?.code?.trim();
    const technical =
      detail && detail !== message
        ? detail
        : code && code !== message
          ? `${code}: ${message}`
          : undefined;
    return { text: message, technical };
  }
  return { text: (fallback ?? '').trim() };
}
