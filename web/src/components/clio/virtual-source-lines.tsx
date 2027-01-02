import { useContext, useEffect, useMemo, useRef, type ClipboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ThemedToken } from 'shiki';
import type { CodeLanguage } from '@clio/view-kit/react/code-language';
import { TokenSpan } from '@clio/view-kit/react/code-block';
import { cn } from '@clio/view-kit/react/cn';
import { indentColumns, leadingWhitespace, splitIndent } from '@clio/view-kit/react/source-indent';
import { SourceWindowContext } from '@/lib/source-window';
import { useInterfaceScale } from '@clio/view-kit/react/theme-values';
import { useChunkedHighlight } from './source-highlight';

/** Matches the highlighted source's 11.5px/1.65 lines at the default interface size. Unit: CSS px. */
const SOURCE_LINE_HEIGHT_PX = 19;
/** Rows from the end at which a windowed file asks for its next window. */
const END_REACHED_ROWS = 200;
/**
 * Maximum UTF-16 code units placed in a single virtualized row.
 * Normal lines stay 1:1 with physical lines; extraordinarily long single-line
 * payloads (such as 512 KB-4 MB saved JSON reports) split into continuation
 * rows so wrapped mode stays virtualized without ResizeObserver storms and
 * unwrapped mode stays well below Chromium's horizontal paint-blanking limit.
 */
const MAX_WRAPPED_ROW_CHARS = 4_096;
const MAX_UNWRAPPED_ROW_CHARS = 8_192;
/** Cap hanging indent carried onto continuation rows of a split long line. Unit: ch. */
const MAX_CONTINUATION_INDENT_CH = 16;

interface DisplayRow {
  lineIndex: number;
  /** 1-based physical line number on the line's first row; undefined on continuations. */
  lineNumber: number | undefined;
  text: string;
  /** True when this row holds the entire physical line (eligible for Shiki tokens). */
  wholeLine: boolean;
  /** Hanging indent (ch) carried onto wrapped continuation rows of a split long line. */
  continuationIndent: number;
}

function nextSegmentEnd(text: string, start: number, maxChars: number): number {
  const end = Math.min(text.length, start + maxChars);
  if (end >= text.length) return end;
  // Never split a UTF-16 surrogate pair across virtual continuation rows.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) return end - 1;
  return end;
}

function buildDisplayRows(lines: readonly string[], maxChars: number): DisplayRow[] {
  const rows: DisplayRow[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? '';
    if (line.length <= maxChars) {
      rows.push({
        lineIndex,
        lineNumber: lineIndex + 1,
        text: line,
        wholeLine: true,
        continuationIndent: 0,
      });
      continue;
    }
    const continuationIndent = Math.min(
      indentColumns(leadingWhitespace(line)),
      MAX_CONTINUATION_INDENT_CH,
    );
    let start = 0;
    while (start < line.length) {
      const end = nextSegmentEnd(line, start, maxChars);
      rows.push({
        lineIndex,
        lineNumber: start === 0 ? lineIndex + 1 : undefined,
        text: line.slice(start, end),
        wholeLine: false,
        continuationIndent: start === 0 ? 0 : continuationIndent,
      });
      start = end;
    }
  }
  return rows;
}

/**
 * Serializes one DOM Range inside VirtualSourceLines so adjacent virtual
 * continuation rows of a split physical line concatenate without artificial
 * newlines, while real physical line breaks and enclosed empty lines stay
 * intact. Returns null if the range extends outside the source container.
 */
function serializeRangeFromSource(
  container: HTMLElement,
  rows: readonly DisplayRow[],
  range: Range,
): { text: string; crossesSplitSegment: boolean } | null {
  if (
    range.collapsed ||
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }
  const rowEls = container.querySelectorAll<HTMLElement>('[data-index]');
  const selected: { lineIndex: number; text: string }[] = [];
  let lastTouchedLineIndex: number | undefined;
  let crossesSplitSegment = false;
  const subRange = container.ownerDocument.createRange();

  for (const rowEl of rowEls) {
    const rawIndex = rowEl.getAttribute('data-index');
    if (rawIndex === null) continue;
    const row = rows[Number(rawIndex)];
    if (!row) continue;

    if (range.comparePoint(rowEl, 0) > 0) break;
    if (range.comparePoint(rowEl, rowEl.childNodes.length) < 0) continue;

    // Detect crossing a virtual continuation boundary even when the range starts
    // or ends at offset 0 of an adjacent segment (e.g. triple-click or edge drag).
    if (lastTouchedLineIndex === row.lineIndex) crossesSplitSegment = true;
    lastTouchedLineIndex = row.lineIndex;

    const contentEl = rowEl.querySelector<HTMLElement>('[data-source-content]');
    if (!contentEl) continue;

    const startRel = range.comparePoint(contentEl, 0);
    if (startRel > 0) break;
    const endRel = range.comparePoint(contentEl, contentEl.childNodes.length);
    if (endRel < 0) continue;

    let text: string;
    if (row.text.length === 0) {
      if (
        range.comparePoint(rowEl, 0) === 0 &&
        range.comparePoint(rowEl, rowEl.childNodes.length) === 0
      ) {
        text = '';
      } else {
        continue;
      }
    } else if (startRel === 0 && endRel === 0) {
      text = row.text;
    } else {
      subRange.selectNodeContents(contentEl);
      if (startRel < 0) subRange.setStart(range.startContainer, range.startOffset);
      if (endRel > 0) subRange.setEnd(range.endContainer, range.endOffset);
      text = subRange.toString();
      if (text.length === 0) continue;
    }

    selected.push({ lineIndex: row.lineIndex, text });
  }

  if (selected.length === 0) return null;
  let out = selected[0]!.text;
  for (let i = 1; i < selected.length; i += 1) {
    out += selected[i]!.lineIndex === selected[i - 1]!.lineIndex ? '' : '\n';
    out += selected[i]!.text;
  }
  return { text: out, crossesSplitSegment };
}

/** Numbered source lines; only the rows in view are in the document. */
export function VirtualSourceLines({
  content,
  wrap,
  language,
  headerRow = false,
  className,
  ...props
}: {
  content: string;
  wrap: boolean;
  /** Colours the lines once tokenized; plain text and unknown languages stay plain. */
  language?: CodeLanguage;
  /** The first line names the columns and reads faint. */
  headerRow?: boolean;
  className?: string;
  role?: string;
  'aria-label'?: string;
  'data-comment-text'?: 'source';
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The lines are sized in rem, so the estimate scales with Interface size.
  const scale = useInterfaceScale();
  const lineHeight = SOURCE_LINE_HEIGHT_PX * scale;
  const lines = useMemo(() => content.replace(/\r?\n$/u, '').split(/\r?\n/u), [content]);
  const maxRowChars = wrap ? MAX_WRAPPED_ROW_CHARS : MAX_UNWRAPPED_ROW_CHARS;
  const rows = useMemo(() => buildDisplayRows(lines, maxRowChars), [lines, maxRowChars]);
  const tokensAt = useChunkedHighlight(lines, language);
  // oxlint-disable-next-line react/incompatible-library -- TanStack owns these functions.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => lineHeight,
    overscan: 20,
  });
  // A wrapped line can span rows, so measured sizes from the other mode no longer hold.
  useEffect(() => virtualizer.measure(), [virtualizer, wrap, lineHeight]);
  const items = virtualizer.getVirtualItems();
  const sourceWindow = useContext(SourceWindowContext);
  const lastIndex = items.at(-1)?.index ?? 0;
  const onEndReached = sourceWindow?.onEndReached;
  const scrollOffset = virtualizer.scrollOffset;
  // Require real downward scrolling near the bottom so a chunk with few long lines
  // (for example, a 2-line JSON report) never auto-drains the window budget on open.
  useEffect(() => {
    if (!onEndReached || items.length === 0) return;
    if (lastIndex < rows.length - END_REACHED_ROWS) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl || scrollEl.scrollTop <= 0) return;
    const remainingPx = scrollEl.scrollHeight - (scrollEl.scrollTop + scrollEl.clientHeight);
    if (remainingPx <= END_REACHED_ROWS * lineHeight) onEndReached();
  }, [items.length, lastIndex, lineHeight, onEndReached, rows.length, scrollOffset]);
  const gutter = `${String(lines.length).length + 1}ch`;
  const handleCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    const container = scrollRef.current;
    const selection = window.getSelection();
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return;
    if (!event.clipboardData) return;

    const parts: string[] = [];
    let crossesSplitSegment = false;
    for (let i = 0; i < selection.rangeCount; i += 1) {
      const serialized = serializeRangeFromSource(container, rows, selection.getRangeAt(i));
      // Leave selections that extend outside VirtualSourceLines to the browser.
      if (!serialized) return;
      if (serialized.crossesSplitSegment) crossesSplitSegment = true;
      parts.push(serialized.text);
    }
    if (!crossesSplitSegment) return;
    event.clipboardData.setData('text/plain', parts.join('\n'));
    event.preventDefault();
  };
  return (
    <div
      {...props}
      ref={scrollRef}
      className={cn(
        'min-h-0 min-w-0 overflow-auto bg-background font-mono text-label leading-[1.1875rem] text-foreground',
        className,
      )}
      data-slot="virtual-source"
      onCopy={handleCopy}
    >
      <div
        className={cn('relative p-4', wrap ? 'w-full' : 'w-max min-w-full')}
        style={{ height: virtualizer.getTotalSize() + 32 * scale }}
      >
        {/* i18n-ignore: CSS transform, not copy */}
        <div style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}>
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <div
                key={item.key}
                data-index={item.index}
                data-line={row.lineIndex + 1}
                ref={wrap ? virtualizer.measureElement : undefined}
                className={cn(
                  'flex',
                  wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre',
                )}
                style={wrap ? undefined : { height: lineHeight }}
              >
                <span
                  aria-hidden="true"
                  data-comment-skip=""
                  className="mr-4 shrink-0 select-none text-right text-muted-foreground/50"
                  style={{ width: gutter }}
                >
                  {row.lineNumber ?? ''}
                </span>
                <SourceLineContent
                  tokens={row.wholeLine ? tokensAt(row.lineIndex) : undefined}
                  text={row.text}
                  wrap={wrap}
                  continuationIndent={row.continuationIndent}
                  isContinuation={row.lineNumber === undefined}
                  className={cn('min-w-0', headerRow && row.lineIndex === 0 && 'text-faint')}
                  data-source-header={headerRow && row.lineIndex === 0 ? '' : undefined}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** One line's code; a wrapped line's continuation rows hang at its own indent. */
function SourceLineContent({
  tokens,
  text,
  wrap,
  continuationIndent,
  isContinuation,
  className,
  ...props
}: {
  tokens: ThemedToken[] | undefined;
  text: string;
  wrap: boolean;
  continuationIndent: number;
  isContinuation: boolean;
  className: string;
  'data-source-header'?: string;
}) {
  const lead = isContinuation || tokens ? undefined : leadingWhitespace(text);
  const split = tokens ? splitIndent(tokens) : undefined;
  const indent = isContinuation ? '' : (split?.lead ?? lead ?? '');
  const columns = isContinuation
    ? continuationIndent
    : split
      ? split.columns
      : indentColumns(indent);
  const hang = wrap && columns > 0;
  return (
    <span
      {...props}
      className={cn(className, hang && 'relative')}
      data-source-content=""
      // The indent leaves the inline flow when wrapping, so a row never breaks
      // before the line's first word and continuation rows keep the indent.
      style={hang ? { paddingLeft: `${columns}ch` } : undefined}
    >
      {indent && (
        <span className={cn('whitespace-pre', hang && 'absolute left-0')} data-indent="">
          {indent}
        </span>
      )}
      {split
        ? split.rest.map((token, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- tokens are positional.
            <TokenSpan key={index} token={token} />
          ))
        : text.slice(indent.length)}
    </span>
  );
}
