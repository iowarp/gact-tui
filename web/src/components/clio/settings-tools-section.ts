import type { ToolSetting } from '@clio/core/v3';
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
  /** Instead of tools: why there are none yet ("Not loaded yet"). */
  notice?: {
    text: string;
    status: string;
    tone: StatusTone;
    title?: string;
    /** Raw error type/code kept one click away under Technical details. */
    technical?: string;
    /** A failed read offers Retry on its row, as every Settings error does. */
    retry?: () => void;
  };
  /** While its tools load: how many rows to hold space for, so the page doesn't jump. */
  reserveRows?: number;
}

/**
 * Splits a raw backend error like "PrepareError: mcp_prepare_launcher_missing: 'foo' is not on PATH"
 * or "server could not be started or reached: PrepareError: mcp_prepare_launcher_missing: ..."
 * so the UI leads with the plain sentence while keeping the full raw string
 * one click away under Technical details, without rewriting the text.
 */
export function splitErrorNotice(raw: string): { text: string; technical?: string } {
  const trimmed = raw.trim();
  const match =
    /^(?:[^:]+:\s+)?(?:[A-Z][A-Za-z0-9_]*Error:\s+(?:[a-z][a-z0-9_]+:\s+)*|(?:[a-z][a-z0-9]*_[a-z0-9_]+:\s+)+)(.+)$/su.exec(
      trimmed,
    );
  if (match && match[1]?.trim()) {
    return { text: match[1].trim(), technical: trimmed };
  }
  return { text: trimmed };
}
