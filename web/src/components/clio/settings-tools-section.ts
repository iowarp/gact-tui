import type { StructuredError, ToolSetting } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { BLOCKED_BY_SYSTEM_POLICY, blockedBySystemPolicySentence } from '@/lib/mcp-preparation';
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

function summaryStderrLine(text: string): string {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  // i18n-ignore: Python traceback header detection when summarizing raw stderr
  if (lines[0]!.startsWith('Traceback (most recent call last):')) {
    return lines[lines.length - 1] ?? '';
  }
  return lines[0] ?? '';
}

const PATH_LIKE = /^(?:[A-Za-z]:[\\/]|\\\\|\/|~[\\/])/u;

function firstLine(text: string): string {
  return text.split(/\r?\n/u)[0]?.trim() ?? '';
}

function compactLine(text: string): string {
  return text.length > 180 ? `${text.slice(0, 179)}…` : text;
}

/**
 * Formats a structured backend error `{ message, code, detail, exit_code?, stderr? }`
 * into a localized primary sentence plus optional technical detail.
 */
export function formatStructuredError(
  error: StructuredError | null | undefined,
  fallback?: string,
): { text: string; technical?: string } {
  const detail = error?.detail?.trim() ?? '';
  const code = error?.code?.trim() ?? '';
  const rawMessage = error?.message?.trim() ?? '';
  const launcherMissingMatch =
    /^['"\u2018\u2019]?([^'"\u2018\u2019]+)['"\u2018\u2019]?\s+is not on PATH\.?$/iu.exec(
      rawMessage || (fallback ?? '').trim(),
    );
  const missingLauncherCommand =
    code === 'launcher_missing'
      ? (launcherMissingMatch?.[1]?.trim() ?? rawMessage)
      : launcherMissingMatch?.[1]?.trim();
  const exitCode =
    typeof error?.exit_code === 'number' && Number.isInteger(error.exit_code)
      ? error.exit_code
      : (() => {
          const match = /\(exit code (-?\d+)\)/iu.exec(detail || rawMessage);
          return match ? Number.parseInt(match[1]!, 10) : null;
        })();
  const stderrRaw =
    error?.stderr?.trim() ||
    (() => {
      // i18n-ignore: matches backend diagnostic prefix when parsing raw stderr
      const marker = '; its server wrote:';
      const source = detail || rawMessage;
      const idx = source.toLowerCase().indexOf(marker);
      return idx >= 0 ? source.slice(idx + marker.length).trim() : '';
    })();
  const stderrLine = stderrRaw ? compactLine(summaryStderrLine(stderrRaw)) : '';
  const rawTechnical =
    detail && detail !== rawMessage
      ? detail
      : code && rawMessage && code !== rawMessage
        ? `${code}: ${rawMessage}`
        : detail || undefined;
  const dedupedTechnical = (primary: string, candidate: string | undefined): string | undefined => {
    const trimmed = candidate?.trim();
    if (!trimmed) return undefined;
    if (trimmed === primary) return undefined;
    if (code && trimmed === `${code}: ${primary}`) return undefined;
    return trimmed;
  };

  if (code === BLOCKED_BY_SYSTEM_POLICY) {
    const text = blockedBySystemPolicySentence(detail);
    return { text, technical: dedupedTechnical(text, rawMessage || undefined) };
  }
  // A program given by path names that path: "no program at …", not the whole sentence in quotes.
  const missingPath = code === 'launcher_missing' ? firstLine(detail) : '';
  if (missingPath && PATH_LIKE.test(missingPath)) {
    const text = t`There is no program at ‘${ph({ path: missingPath })}’.`;
    return { text, technical: dedupedTechnical(text, rawMessage || undefined) };
  }
  if (missingLauncherCommand) {
    const text = t`‘${ph({ command: missingLauncherCommand })}’ is not installed or not on PATH.`;
    const redundantDetail =
      !detail ||
      detail === rawMessage ||
      (!detail.includes('\n') &&
        ((rawMessage && detail.endsWith(rawMessage)) ||
          /['"`]?[^'"`\s]+['"`]?\s+is not on PATH\.?$/i.test(detail)));
    return {
      text,
      technical: redundantDetail ? undefined : detail,
    };
  }
  if (exitCode !== null && stderrLine) {
    const text = t`Server exited with code ${ph({ code: String(exitCode) })}: ${ph({ detail: stderrLine })}`;
    return {
      text,
      technical: dedupedTechnical(text, detail || rawMessage || rawTechnical),
    };
  }
  if (exitCode !== null) {
    const text = t`Server exited with code ${ph({ code: String(exitCode) })}.`;
    return {
      text,
      technical: dedupedTechnical(text, detail || rawMessage || rawTechnical),
    };
  }
  if (stderrLine) {
    return {
      text: stderrLine,
      technical: dedupedTechnical(stderrLine, detail || rawMessage || rawTechnical),
    };
  }
  if (rawMessage) {
    if (rawMessage.toLowerCase() === 'connection closed') {
      const text = t`The server exited before it could connect.`;
      return {
        text,
        technical: dedupedTechnical(text, detail || rawMessage),
      };
    }
    return { text: rawMessage, technical: dedupedTechnical(rawMessage, rawTechnical) };
  }
  const fallbackTrimmed = (fallback ?? '').trim();
  if (fallbackTrimmed.toLowerCase() === 'connection closed') {
    const text = t`The server exited before it could connect.`;
    return { text, technical: dedupedTechnical(text, fallbackTrimmed) };
  }
  return { text: fallbackTrimmed, technical: dedupedTechnical(fallbackTrimmed, rawTechnical) };
}
