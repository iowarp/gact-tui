const ADSORBATE_TOKEN =
  /^(?:(?:cis|trans|ads|surf|bridge|top|hollow|fcc|hcp)-)?(?:[A-Z][a-z]?[0-9\u2080-\u2089\u207a\u207b]*|\([A-Za-z0-9\u2080-\u2089\u207a\u207b]+\)[0-9\u2080-\u2089]*)+$/u;

const TOKEN_BOUNDARY = /[\s[{,;:=\u2192\u2194+/\u2013\u2014*]/u;

function isAdsorbateBefore(text: string, index: number): boolean {
  if (index <= 0) return false;
  let start = index;
  let parenDepth = 0;
  while (start > 0) {
    const ch = text[start - 1]!;
    if (ch === ')') {
      parenDepth++;
      start--;
      continue;
    }
    if (ch === '(') {
      if (parenDepth === 0) break;
      parenDepth--;
      start--;
      continue;
    }
    if (parenDepth === 0 && TOKEN_BOUNDARY.test(ch)) break;
    start--;
  }
  if (parenDepth !== 0 || start === index) return false;
  return ADSORBATE_TOKEN.test(text.slice(start, index));
}

function isWordOrPunctChar(ch: string | undefined): boolean {
  return Boolean(ch && !/\s/u.test(ch));
}

function normalizeProseParagraph(paragraph: string): string {
  if (!paragraph.includes('*')) return paragraph;
  let out = '';
  let boldOpen = false;
  let italicOpen = false;
  let i = 0;

  while (i < paragraph.length) {
    const ch = paragraph[i]!;
    if (ch === '\\' && i + 1 < paragraph.length) {
      out += paragraph.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch !== '*') {
      out += ch;
      i++;
      continue;
    }

    let runEnd = i;
    while (runEnd < paragraph.length && paragraph[runEnd] === '*') runEnd++;
    const runLen = runEnd - i;
    const prev = i > 0 ? paragraph[i - 1] : undefined;
    const next = runEnd < paragraph.length ? paragraph[runEnd] : undefined;
    const leftFlanking = isWordOrPunctChar(next);
    const rightFlanking = isWordOrPunctChar(prev);
    const afterAdsorbate = isAdsorbateBefore(paragraph, i);

    if (runLen === 1) {
      if (afterAdsorbate && !italicOpen) {
        // Use the numeric HTML entity rather than `\*` so Streamdown's
        // incomplete-markdown fixer (remend) never miscounts literal adsorbate
        // stars as unclosed emphasis delimiters.
        out += '&#42;';
      } else {
        if (italicOpen && rightFlanking) italicOpen = false;
        else if (!italicOpen && leftFlanking) italicOpen = true;
        out += '*';
      }
    } else if (runLen === 2) {
      if (boldOpen && rightFlanking) boldOpen = false;
      else if (!boldOpen && leftFlanking) boldOpen = true;
      out += '**';
    } else if (runLen === 3) {
      if (boldOpen && !italicOpen && afterAdsorbate) {
        // Adsorbate `*` immediately followed by closing `**` (e.g. `**CO₂* + H* → trans-COOH***`).
        boldOpen = false;
        out += '&#42;**';
      } else {
        if (boldOpen && italicOpen && rightFlanking) {
          boldOpen = false;
          italicOpen = false;
        } else if (!boldOpen && !italicOpen && leftFlanking) {
          boldOpen = true;
          italicOpen = true;
        }
        out += '***';
      }
    } else {
      out += paragraph.slice(i, runEnd);
    }

    i = runEnd;
  }

  return out;
}

/**
 * Escapes surface-chemistry adsorbate stars (e.g. `CO₂*`, `H*`, `trans-COOH*`)
 * in Markdown prose so they render as literal `*` instead of closing or opening
 * CommonMark emphasis (`**CO₂* + H* → trans-COOH***` -> bold `CO₂* + H* → trans-COOH*`).
 * Skips fenced code blocks, inline code spans, and math delimiters.
 */
export function escapeAdsorbateStars(markdown: string): string {
  if (!markdown.includes('*')) return markdown;

  const out: string[] = [];
  let i = 0;
  let proseStart = 0;
  let fenceChar = '';
  let fenceLen = 0;
  let atLineStart = true;

  const flushProse = (end: number) => {
    if (end <= proseStart) {
      proseStart = end;
      return;
    }
    const chunk = markdown.slice(proseStart, end);
    // Process paragraph-by-paragraph so emphasis state never leaks across blank lines.
    const parts = chunk.split(/(\r?\n[ \t]*\r?\n)/u);
    for (let p = 0; p < parts.length; p++) {
      out.push(p % 2 === 1 ? parts[p]! : normalizeProseParagraph(parts[p]!));
    }
    proseStart = end;
  };

  while (i < markdown.length) {
    const ch = markdown[i]!;

    // Track fenced code blocks (``` or ~~~) at line start.
    if (atLineStart) {
      let ws = i;
      while (ws < markdown.length && (markdown[ws] === ' ' || markdown[ws] === '\t')) ws++;
      const marker = markdown[ws];
      if (marker === '`' || marker === '~') {
        let end = ws;
        while (end < markdown.length && markdown[end] === marker) end++;
        const len = end - ws;
        if (len >= 3) {
          if (!fenceChar) {
            flushProse(i);
            fenceChar = marker;
            fenceLen = len;
          } else if (marker === fenceChar && len >= fenceLen) {
            let lineEnd = end;
            while (lineEnd < markdown.length && markdown[lineEnd] !== '\n') lineEnd++;
            if (lineEnd < markdown.length) lineEnd++;
            out.push(markdown.slice(proseStart, lineEnd));
            proseStart = lineEnd;
            fenceChar = '';
            fenceLen = 0;
            i = lineEnd;
            atLineStart = true;
            continue;
          }
        }
      }
      atLineStart = false;
    }

    if (fenceChar) {
      if (ch === '\n') atLineStart = true;
      i++;
      continue;
    }

    // Inline code spans (`...`).
    if (ch === '`') {
      let tickEnd = i;
      while (tickEnd < markdown.length && markdown[tickEnd] === '`') tickEnd++;
      const ticks = markdown.slice(i, tickEnd);
      const close = markdown.indexOf(ticks, tickEnd);
      if (close >= 0) {
        flushProse(i);
        const spanEnd = close + ticks.length;
        out.push(markdown.slice(i, spanEnd));
        proseStart = spanEnd;
        i = spanEnd;
        continue;
      }
      i = tickEnd;
      continue;
    }

    // Inline / display math ($...$, $$...$$, \(...\), \[...\]).
    if (ch === '$' && (i === 0 || markdown[i - 1] !== '\\')) {
      const isDisplay = markdown[i + 1] === '$';
      const delim = isDisplay ? '$$' : '$';
      const close = markdown.indexOf(delim, i + delim.length);
      if (close >= 0) {
        flushProse(i);
        const spanEnd = close + delim.length;
        out.push(markdown.slice(i, spanEnd));
        proseStart = spanEnd;
        i = spanEnd;
        continue;
      }
    } else if (ch === '\\' && (markdown[i + 1] === '(' || markdown[i + 1] === '[')) {
      const closeDelim = markdown[i + 1] === '(' ? '\\)' : '\\]';
      const close = markdown.indexOf(closeDelim, i + 2);
      if (close >= 0) {
        flushProse(i);
        const spanEnd = close + 2;
        out.push(markdown.slice(i, spanEnd));
        proseStart = spanEnd;
        i = spanEnd;
        continue;
      }
    }

    if (ch === '\n') atLineStart = true;
    i++;
  }

  if (fenceChar) {
    out.push(markdown.slice(proseStart));
  } else {
    flushProse(markdown.length);
  }
  return out.join('');
}
