/** The part of a hast table-cell child this check reads. */
export type CellChild = {
  type: string;
  tagName?: string;
  value?: string;
  children?: readonly CellChild[];
};

const COMPACT_SINGLE_TOKEN_MAX = 40;
const COMPACT_VALUE_PAIR_MAX = 32;
const CJK_COMPACT_VALUE_MAX = 10;
const PROSE_CELL_MIN = 48;
const CJK_PROSE_CELL_MIN = 20;
const HYPHENATED_TOKEN_MAX = 32;
const SENTENCE_PUNCTUATION = /[,;:()[\]{}、。！？；]/;
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const INLINE_FORMATTING_TAGS = new Set([
  'b',
  'code',
  'del',
  'em',
  'i',
  'mark',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
]);
const HYPHENATED_TOKEN_RE =
  /(?:--?)?[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}_.]+(?:-[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}_.]+)+/gu;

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
    } else if (child.type === 'element' && child.tagName && INLINE_FORMATTING_TAGS.has(child.tagName)) {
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
    if (CJK_RE.test(text)) {
      return !SENTENCE_PUNCTUATION.test(text) && text.length <= CJK_COMPACT_VALUE_MAX;
    }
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
  if (CJK_RE.test(text)) return text.length >= CJK_PROSE_CELL_MIN;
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
