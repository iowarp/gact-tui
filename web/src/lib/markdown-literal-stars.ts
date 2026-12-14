/**
 * Escape literal trailing asterisks inside `**...**` strong emphasis so
 * CommonMark does not split the opening `**` across them.
 *
 * Example: `**CO₂* + H* → trans-COOH***` or `**p* < 0.05**`.
 * In CommonMark, right-flanking single `*` runs inside an open `**` split the
 * `**` opener into two `<em>` tags and leave the closing `***` / `**` literal.
 * This pass is pure delimiter grammar — domain-agnostic, skipping code spans,
 * fenced code blocks, and math spans, while preserving nested `**bold *italic* bold**`,
 * `**bold *italic***`, and `***bold italic***`.
 */

const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;

interface StarRun {
  start: number;
  len: number;
  leftFlanking: boolean;
  rightFlanking: boolean;
}

function isWhitespace(ch: string | undefined): boolean {
  return ch === undefined || WHITESPACE.test(ch);
}

function isPunctuation(ch: string | undefined): boolean {
  return ch !== undefined && PUNCTUATION.test(ch);
}

function findProtectedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    // Inline code spans: one or more backticks matched by the exact same count.
    if (text[i] === '`') {
      let ticks = 1;
      while (i + ticks < n && text[i + ticks] === '`') ticks++;
      const close = text.indexOf('`'.repeat(ticks), i + ticks);
      if (close !== -1) {
        ranges.push([i, close + ticks]);
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    // Math spans: $$...$$ or $...$ (skip escaped \$).
    if (text[i] === '$' && (i === 0 || text[i - 1] !== '\\')) {
      const dbl = text[i + 1] === '$';
      const delim = dbl ? '$$' : '$';
      let j = i + delim.length;
      while (j < n) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (dbl ? text[j] === '$' && text[j + 1] === '$' : text[j] === '$') {
          ranges.push([i, j + delim.length]);
          i = j + delim.length;
          j = -1;
          break;
        }
        j++;
      }
      if (j === -1) continue;
    }
    i++;
  }
  return ranges;
}

function normalizeParagraph(paragraph: string): string {
  if (!paragraph.includes('**')) return paragraph;
  const protectedRanges = findProtectedRanges(paragraph);
  let rangeIdx = 0;
  const isProtected = (pos: number): boolean => {
    while (rangeIdx < protectedRanges.length && protectedRanges[rangeIdx][1] <= pos) {
      rangeIdx++;
    }
    return (
      rangeIdx < protectedRanges.length &&
      pos >= protectedRanges[rangeIdx][0] &&
      pos < protectedRanges[rangeIdx][1]
    );
  };

  const runs: StarRun[] = [];
  for (let i = 0; i < paragraph.length; ) {
    if (paragraph[i] === '\\') {
      i += 2;
      continue;
    }
    if (paragraph[i] !== '*' || isProtected(i)) {
      i++;
      continue;
    }
    let len = 1;
    while (i + len < paragraph.length && paragraph[i + len] === '*' && !isProtected(i + len)) {
      len++;
    }
    const prev = i > 0 ? paragraph[i - 1] : undefined;
    const next = i + len < paragraph.length ? paragraph[i + len] : undefined;
    const leftFlanking =
      !isWhitespace(next) && (!isPunctuation(next) || isWhitespace(prev) || isPunctuation(prev));
    const rightFlanking =
      !isWhitespace(prev) && (!isPunctuation(prev) || isWhitespace(next) || isPunctuation(next));
    runs.push({ start: i, len, leftFlanking, rightFlanking });
    i += len;
  }

  if (runs.length < 2) return paragraph;

  const escapePositions: number[] = [];
  for (let i = 0; i < runs.length; i++) {
    const opener = runs[i];
    if (opener.len !== 2 || !opener.leftFlanking || opener.rightFlanking) continue;

    let innerItalicDepth = 0;
    const unmatchedSingles: number[] = [];
    let matchedEnd = -1;

    for (let j = i + 1; j < runs.length; j++) {
      const r = runs[j];
      if (r.len === 1) {
        if (r.leftFlanking && !r.rightFlanking) {
          innerItalicDepth++;
        } else if (r.rightFlanking && !r.leftFlanking) {
          if (innerItalicDepth > 0) innerItalicDepth--;
          else unmatchedSingles.push(r.start);
        }
        continue;
      }
      if (r.len === 2 && r.rightFlanking) {
        if (unmatchedSingles.length > 0) {
          escapePositions.push(...unmatchedSingles);
        }
        matchedEnd = j;
        break;
      }
      if (r.len === 3 && r.rightFlanking && !r.leftFlanking) {
        if (innerItalicDepth === 0) {
          escapePositions.push(...unmatchedSingles, r.start);
        }
        matchedEnd = j;
        break;
      }
      if (r.len === 2 && r.leftFlanking && !r.rightFlanking) {
        break;
      }
    }

    if (matchedEnd !== -1) i = matchedEnd;
  }

  if (escapePositions.length === 0) return paragraph;

  escapePositions.sort((a, b) => a - b);
  let out = '';
  let cursor = 0;
  for (const pos of escapePositions) {
    out += paragraph.slice(cursor, pos) + '\\';
    cursor = pos;
  }
  return out + paragraph.slice(cursor);
}

export function normalizeLiteralStarsInStrong(markdown: string): string {
  if (!markdown.includes('**')) return markdown;
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fenceChar = '';
  let fenceLen = 0;
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    out.push(normalizeParagraph(paragraphLines.join('\n')));
    paragraphLines = [];
  };

  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceChar) {
      out.push(line);
      if (
        fenceMatch &&
        fenceMatch[1][0] === fenceChar &&
        fenceMatch[1].length >= fenceLen &&
        line.slice(fenceMatch[0].length).trim() === ''
      ) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    if (fenceMatch) {
      flushParagraph();
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      out.push(line);
      continue;
    }
    if (line.trim() === '') {
      flushParagraph();
      out.push(line);
      continue;
    }
    paragraphLines.push(line);
  }
  flushParagraph();
  return out.join('\n');
}
