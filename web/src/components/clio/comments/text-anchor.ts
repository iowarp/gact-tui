import type { DocumentAnchor } from '@clio/core/v3';
import { clampTo } from '@/lib/transcript-content-selection';

/** Characters of context kept before and after a selection (comments.context_chars). */
export const CONTEXT_CHARS = 64;

/** Text in the page that is not the document's: a view's own marks, and its styles. */
const NOT_READ = '[data-comment-skip], style, script';

const collapse = (text: string) => text.replace(/\s+/gu, ' ');

/**
 * A view of a file as it is written carries this on its element, so a quote made in it says
 * so, and its rows carry `data-line`, their line of the file.
 */
const SOURCE_TEXT = '[data-comment-text="source"]';

/** The file's line a node of a source view is in; nothing for a node that is in none. */
export function sourceLineOf(node: Node): number | undefined {
  const element = node instanceof Element ? node : node.parentElement;
  const row = element?.closest<HTMLElement>(`${SOURCE_TEXT} [data-line]`);
  const line = Number(row?.dataset.line);
  return Number.isInteger(line) && line > 0 ? line : undefined;
}

/**
 * A `text-quote` anchor for the selection inside `container`: the exact text, up to 64
 * characters before and after it, its offsets in the container's text, and whether that is the
 * file's source or what a page shows of it, so the server looks for the quote in the same text
 * and finds the right one when it appears more than once (comments plan, anchors).
 */
export function textQuoteFromSelection(
  container: HTMLElement,
  selection: Selection | null = window.getSelection(),
): DocumentAnchor | undefined {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return undefined;
  // A whole last paragraph, picked with three clicks, ends after the container.
  const range = clampTo(selection.getRangeAt(0), container);
  if (!container.contains(range.commonAncestorContainer)) return undefined;
  const exact = collapse(rangeText(range)).trim();
  if (!exact) return undefined;
  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const prefixText = collapse(rangeText(before));
  const after = document.createRange();
  after.selectNodeContents(container);
  after.setStart(range.endContainer, range.endOffset);
  const suffixText = collapse(rangeText(after));
  const start = prefixText.length;
  const common = range.commonAncestorContainer;
  const within = common instanceof Element ? common : common.parentElement;
  return {
    profile: 'text-quote',
    exact,
    prefix: prefixText.slice(-CONTEXT_CHARS),
    suffix: suffixText.slice(0, CONTEXT_CHARS),
    start,
    end: start + exact.length,
    quoted_from: within?.closest(SOURCE_TEXT) ? 'source' : 'rendered',
  };
}

/**
 * The text a range covers as the document's own text: content marked `data-comment-skip`
 * (a source view's line numbers and problem icons) is left out, and each line of a source
 * view starts a new line, so the quote and its context match the file.
 */
function rangeText(range: Range): string {
  const common = range.commonAncestorContainer;
  if (common.nodeType === Node.TEXT_NODE) {
    if (common.parentElement?.closest(NOT_READ)) return '';
    return range.toString();
  }
  const walker = document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
  let text = '';
  let row: number | undefined;
  let first = true;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const parent = node.parentElement;
    if (parent?.closest(NOT_READ)) continue;
    const here = sourceLineOf(node);
    if (!first && here !== row) text += '\n';
    row = here;
    first = false;
    let part = node.textContent ?? '';
    if (node === range.endContainer) part = part.slice(0, range.endOffset);
    if (node === range.startContainer) part = part.slice(range.startOffset);
    text += part;
  }
  return text;
}

interface TextPoint {
  node: Text;
  offset: number;
}

/**
 * The container's text as `textQuoteFromSelection` reads it (skipped content left out, a
 * newline between the lines of a source view, whitespace runs collapsed), with the DOM point behind
 * each character, so a quote can be found again and turned back into a range.
 */
function containerText(container: HTMLElement): { text: string; points: TextPoint[] } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let text = '';
  const points: TextPoint[] = [];
  let row: number | undefined;
  let first = true;
  const push = (char: string, point: TextPoint) => {
    const space = /\s/u.test(char);
    if (space && text.endsWith(' ')) return;
    text += space ? ' ' : char;
    points.push(point);
  };
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (parent?.closest(NOT_READ)) continue;
    const here = sourceLineOf(node);
    if (!first && here !== row) push('\n', { node, offset: 0 });
    row = here;
    first = false;
    const value = node.textContent ?? '';
    for (let offset = 0; offset < value.length; offset += 1) push(value[offset]!, { node, offset });
  }
  return { text, points };
}

/**
 * The range a `text-quote` anchor marks inside `container`, found again in its current
 * text: the occurrence nearest the anchor's recorded offset, so a quote that appears twice
 * is drawn where it was made. Undefined when the text is no longer there.
 */
export function textQuoteRange(container: HTMLElement, anchor: DocumentAnchor): Range | undefined {
  const exact = anchor.exact ? collapse(anchor.exact) : '';
  if (!exact) return undefined;
  const { text, points } = containerText(container);
  let best = -1;
  for (let at = text.indexOf(exact); at >= 0; at = text.indexOf(exact, at + 1)) {
    if (best < 0 || Math.abs(at - (anchor.start ?? 0)) < Math.abs(best - (anchor.start ?? 0)))
      best = at;
  }
  if (best < 0) return undefined;
  const first = points[best]!;
  const last = points[best + exact.length - 1]!;
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}

/** The boxes of the text a range covers, one per line of each text node, without its gaps. */
export function textRangeRects(range: Range): DOMRect[] {
  const common = range.commonAncestorContainer;
  const root = common.nodeType === Node.TEXT_NODE ? common.parentNode! : common;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const rects: DOMRect[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node) || node.parentElement?.closest(NOT_READ)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    for (const rect of typeof part.getClientRects === 'function' ? part.getClientRects() : []) {
      if (rect.width > 0 && rect.height > 0) rects.push(rect);
    }
  }
  return rects;
}
