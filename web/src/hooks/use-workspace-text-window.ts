import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { TransportError, type WorkspaceFileRange } from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { retryRead } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import {
  TEXT_WINDOW_CHUNK_BYTES,
  TEXT_WINDOW_MAX_BYTES,
  VIEWER_BYTES_GC_TIME_MS as TEXT_WINDOW_GC_TIME_MS,
} from '@/lib/runtime-limits';

/** A refusal (a 4xx, such as a file past the server's read cap) won't change on retry. */
function retryUnlessRefused(failures: number, error: Error): boolean {
  const status = error instanceof TransportError ? (error.status ?? 0) : 0;
  return !(status >= 400 && status < 500) && retryRead(failures, error);
}

/** One ranged read of a file's head. */
export interface TextWindowPage {
  start: number;
  bytes: Uint8Array;
  /** The read reached the end of the file. */
  last: boolean;
  /** The service ignored `Range` and sent the whole file; `bytes` keeps only the bounded head. */
  rangeIgnored: boolean;
}

/** Read one head window, keeping no more than the window budget in memory. */
export async function readHeadWindow(
  read: (range: WorkspaceFileRange) => Promise<Uint8Array>,
  start: number,
  chunk = TEXT_WINDOW_CHUNK_BYTES,
  max = TEXT_WINDOW_MAX_BYTES,
): Promise<TextWindowPage> {
  const remaining = Math.max(0, max - start);
  const limit = Math.min(chunk, remaining);
  if (limit === 0) {
    return { start, bytes: new Uint8Array(0), last: false, rangeIgnored: false };
  }
  // One byte more than the window tells a file that ends exactly here from a longer one.
  const bytes = await read({ start, end: start + limit });
  if (bytes.length > limit + 1) {
    // A whole-file answer: copy only the remaining budget out so the full body can be collected.
    const whole = bytes.length <= max;
    const end = Math.min(bytes.length, max);
    return {
      start,
      bytes: start === 0 && whole ? bytes : bytes.slice(start, end),
      last: whole,
      rangeIgnored: true,
    };
  }
  const last = bytes.length <= limit;
  return { start, bytes: last ? bytes : bytes.subarray(0, limit), last, rangeIgnored: false };
}

export interface TextHead {
  /** Complete lines read from the start of the file (all of it when `complete`). */
  text: string;
  loadedBytes: number;
  complete: boolean;
  /** No further window can be read: the budget is spent or the service cannot range. */
  capped: boolean;
}

/**
 * Largest incomplete edge line trimmed when aligning a ranged window to a newline.
 * Larger partial lines (such as a single-line JSON report field) are kept whole so
 * the window still shows the reader's content instead of cutting back to a brace.
 */
const MAX_LINE_BOUNDARY_TRIM_CHARS = 8 * 1024;

/** Advance past orphaned UTF-8 continuation bytes (10xxxxxx) at the start of a mid-file slice. */
function trimLeadingUtf8Continuation(bytes: Uint8Array): Uint8Array {
  let offset = 0;
  const limit = Math.min(3, bytes.length);
  while (offset < limit && (bytes[offset] & 0xc0) === 0x80) offset += 1;
  return offset > 0 ? bytes.subarray(offset) : bytes;
}

/** Trim a CSV head window back to the last complete RFC 4180 record boundary (outside quotes). */
function trimIncompleteCsvHead(text: string): string {
  let inQuotes = false;
  let lastRecordEnd = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 34) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && code === 10) {
      lastRecordEnd = i + 1;
    }
  }
  return lastRecordEnd > 0 ? text.slice(0, lastRecordEnd) : '';
}

/**
 * Advance a mid-file CSV tail window to the first complete RFC 4180 record boundary.
 * Scanning backwards from EOF (where quotes are balanced) avoids treating an embedded
 * newline inside a cut quoted multiline field as a record boundary.
 */
function trimIncompleteCsvTail(text: string): string {
  let inQuotes = false;
  let earliestRecordStart = -1;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const code = text.charCodeAt(i);
    if (code === 34) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && code === 10) {
      earliestRecordStart = i + 1;
    }
  }
  return earliestRecordStart >= 0 ? text.slice(earliestRecordStart) : '';
}

/** First complete CSV record (outside quotes), without its trailing line ending. */
export function firstCsvRecord(text: string): string | undefined {
  if (!text) return undefined;
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 34) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && code === 10) {
      const end = i > 0 && text.charCodeAt(i - 1) === 13 ? i - 1 : i;
      return text.slice(0, end);
    }
  }
  return text.replace(/\r$/u, '');
}

/** Last `limit` complete logical CSV records (splitting only on newlines outside quotes). */
export function sliceLastCsvRecords(text: string, limit: number): string {
  const body = text.replace(/(?:\r?\n)+$/u, '');
  if (!body || limit <= 0) return '';
  let inQuotes = false;
  let records = 0;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    const code = body.charCodeAt(i);
    if (code === 34) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && code === 10) {
      records += 1;
      if (records === limit) return body.slice(i + 1);
    }
  }
  return body;
}

/** Decode head windows as one stream, ending on a line boundary unless a non-table trailing line is long. */
export function decodeTextHead(
  pages: readonly TextWindowPage[],
  max = TEXT_WINDOW_MAX_BYTES,
  { wholeLines = false }: { wholeLines?: boolean } = {},
): TextHead {
  const decoder = new TextDecoder();
  let text = '';
  let loadedBytes = 0;
  for (const page of pages) {
    text += decoder.decode(page.bytes, { stream: true });
    loadedBytes += page.bytes.length;
  }
  const lastPage = pages.at(-1);
  const complete = lastPage?.last ?? false;
  if (complete) return { text: text + decoder.decode(), loadedBytes, complete, capped: false };
  if (wholeLines) {
    return {
      text: trimIncompleteCsvHead(text),
      loadedBytes,
      complete,
      capped: (lastPage?.rangeIgnored ?? false) || loadedBytes >= max,
    };
  }
  const lineEnd = text.lastIndexOf('\n');
  const trimmed = lineEnd >= 0 ? text.length - (lineEnd + 1) : 0;
  const trimLimit = Math.min(
    MAX_LINE_BOUNDARY_TRIM_CHARS,
    Math.floor(Math.min(text.length, lastPage?.bytes.length ?? text.length) / 2),
  );
  return {
    text: lineEnd >= 0 && trimmed <= trimLimit ? text.slice(0, lineEnd + 1) : text,
    loadedBytes,
    complete,
    capped: (lastPage?.rangeIgnored ?? false) || loadedBytes >= max,
  };
}

/** The last window of a file, from its first whole line unless that would discard a long non-table line. */
export function decodeTextTail(
  bytes: Uint8Array,
  chunk = TEXT_WINDOW_CHUNK_BYTES,
  { wholeLines = false }: { wholeLines?: boolean } = {},
): string {
  const window = bytes.length > chunk ? bytes.subarray(bytes.length - chunk) : bytes;
  if (bytes.length < chunk) return new TextDecoder().decode(window);
  const text = new TextDecoder().decode(trimLeadingUtf8Continuation(window));
  if (wholeLines) return trimIncompleteCsvTail(text);
  const lineStart = text.indexOf('\n');
  const trimLimit = Math.min(MAX_LINE_BOUNDARY_TRIM_CHARS, Math.floor(text.length / 2));
  return lineStart >= 0 && lineStart + 1 <= trimLimit ? text.slice(lineStart + 1) : text;
}

/**
 * A large or unsized workspace text file, read as ranged windows: the head
 * first, more on demand up to the window budget, and the end on request.
 */
export function useWorkspaceTextWindow(
  workspaceId: string,
  path: string,
  {
    enabled = true,
    tail = false,
    head: wantHead = true,
    wholeLines = false,
  }: {
    enabled?: boolean;
    tail?: boolean;
    /** Read the head too; the end alone needs it only for a table's header. */
    head?: boolean;
    /** Always drop incomplete edge lines (required for row-oriented tables like CSV). */
    wholeLines?: boolean;
  } = {},
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const head = useInfiniteQuery({
    queryKey: queryKeys.workspaceFileWindow(scope, workspaceId, path, 'head'),
    queryFn: ({ pageParam, signal }) =>
      readHeadWindow(
        (range) => repository.readWorkspaceFileRange(workspaceId, path, range, signal),
        pageParam,
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      if (lastPage.last || lastPage.rangeIgnored) return undefined;
      const next = lastPage.start + lastPage.bytes.length;
      return pages.reduce((total, page) => total + page.bytes.length, 0) >= TEXT_WINDOW_MAX_BYTES
        ? undefined
        : next;
    },
    enabled: enabled && wantHead,
    retry: retryUnlessRefused,
    gcTime: TEXT_WINDOW_GC_TIME_MS,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const end = useQuery({
    queryKey: queryKeys.workspaceFileWindow(scope, workspaceId, path, 'tail'),
    queryFn: async ({ signal }) => {
      const bytes = await repository.readWorkspaceFileRange(
        workspaceId,
        path,
        { suffix: TEXT_WINDOW_CHUNK_BYTES },
        signal,
      );
      // Keep a copy of only the window when the service sent the whole file.
      return bytes.length > TEXT_WINDOW_CHUNK_BYTES
        ? bytes.slice(bytes.length - TEXT_WINDOW_CHUNK_BYTES)
        : bytes;
    },
    enabled: enabled && tail,
    retry: retryUnlessRefused,
    gcTime: TEXT_WINDOW_GC_TIME_MS,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = head;
  const fetchMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const pages = head.data?.pages;
  const decoded = useMemo(
    () => (pages ? decodeTextHead(pages, TEXT_WINDOW_MAX_BYTES, { wholeLines }) : undefined),
    [pages, wholeLines],
  );
  const tailText = useMemo(
    () => (end.data ? decodeTextTail(end.data, TEXT_WINDOW_CHUNK_BYTES, { wholeLines }) : undefined),
    [end.data, wholeLines],
  );
  return {
    head: decoded,
    headError: head.error,
    // Absent while a window is in flight, so repeated end-of-list signals read it once.
    loadMore: hasNextPage && !isFetchingNextPage ? fetchMore : undefined,
    loadingMore: isFetchingNextPage,
    tail: tailText,
    tailError: end.error,
    tailLoading: end.isLoading,
  };
}
