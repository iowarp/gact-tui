/** The part of a hast table-cell child this check reads. */
export type CellChild = {
  type: string;
  tagName?: string;
  value?: string;
  children?: readonly CellChild[];
};

const COMPACT_SINGLE_TOKEN_MAX = 40;
const COMPACT_VALUE_PAIR_MAX = 32;
const PROSE_CELL_MIN = 48;
const HYPHENATED_TOKEN_MAX = 32;
const SENTENCE_PUNCTUATION = /[,;:()[\]{}]/;
const HYPHENATED_TOKEN_RE = /([A-Za-z0-9_.]+(?:-[A-Za-z0-9_.]+)+)/g;

/**
 * True when a markdown table cell holds one inline code element and nothing
 * else but whitespace. CSS `:only-child` ignores text nodes, so it can't tell
 * an identifier cell from a sentence with one inline code name.
 */
export function isCodeOnlyCell(children: readonly CellChild[] | undefined): boolean {
  let code = 0;
  for (const child of children ?? []) {
    if (child.type === 'text') {
      if (child.value?.trim()) return false;
    } else if (child.type === 'element' && child.tagName === 'code') {
      code += 1;
    } else {
      return false;
    }
  }
  return code === 1;
}

function extractInlineText(children: readonly CellChild[] | undefined): string | null {
  let text = '';
  for (const child of children ?? []) {
    if (child.type === 'text') {
      text += child.value ?? '';
    } else if (child.type === 'element' && child.tagName === 'code') {
      const inner = extractInlineText(child.children);
      if (inner === null) return null;
      text += inner;
    } else {
      return null;
    }
  }
  return text.trim();
}

function extractAnyText(children: readonly CellChild[] | undefined): string {
  let text = '';
  for (const child of children ?? []) {
    if (child.type === 'text') {
      text += child.value ?? '';
    } else if (child.children) {
      text += extractAnyText(child.children);
    }
  }
  return text.trim();
}

/**
 * True when a table cell holds a short non-prose value (date, ID, scientific
 * number, or package+version pair) that should stay on one line instead of
 * breaking at hyphens or spaces when a sibling prose column wants space.
 */
export function isCompactValueCell(children: readonly CellChild[] | undefined): boolean {
  const text = extractInlineText(children);
  if (!text) return false;
  const tokens = text.split(/\s+/);
  if (tokens.length === 1) {
    return text.length <= COMPACT_SINGLE_TOKEN_MAX;
  }
  if (tokens.length === 2) {
    return (
      text.length <= COMPACT_VALUE_PAIR_MAX && /\d/.test(text) && !SENTENCE_PUNCTUATION.test(text)
    );
  }
  return false;
}

/** True when a table cell holds a multi-word prose description that needs a readable measure. */
export function isProseCell(children: readonly CellChild[] | undefined): boolean {
  const text = extractAnyText(children);
  return text.length >= PROSE_CELL_MIN && /\s/.test(text);
}

/** Split text into runs, marking short hyphenated tokens (dates, versions, 1e-12) as nowrap. */
export function splitHyphenatedTokens(text: string): Array<{ text: string; nowrap: boolean }> {
  if (!text.includes('-')) return [{ text, nowrap: false }];
  const parts: Array<{ text: string; nowrap: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(HYPHENATED_TOKEN_RE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (token.length > HYPHENATED_TOKEN_MAX) continue;
    if (start > last) parts.push({ text: text.slice(last, start), nowrap: false });
    parts.push({ text: token, nowrap: true });
    last = start + token.length;
  }
  if (parts.length === 0) return [{ text, nowrap: false }];
  if (last < text.length) parts.push({ text: text.slice(last), nowrap: false });
  return parts;
}
