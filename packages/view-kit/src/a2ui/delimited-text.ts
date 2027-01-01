/**
 * How CLIO reads a delimited text file (CSV, TSV): what stands before the table, which
 * separator it uses and where its header is. The service reads the same files by the same
 * rules (clio-agent `gact/artifacts/delimited_head.py`), so a table looks the same in the
 * file viewer, in a surface that names the file and in a plugin's page.
 */

export interface DelimitedText {
  /** The comment lines before the table, as written. */
  comments: string[];
  delimiter: string;
  /** The text from the header line on. */
  table: string;
}

/**
 * What starts a comment line: `#` (data archives, NumPy, R), `%` (MATLAB, Octave, ARFF)
 * and `//` (instrument and simulation output). Only lines before the table are comments;
 * inside it such a line is a row.
 */
const COMMENT = /^\s*(#|%|\/\/)/u;
/** The separators looked for. Of two that fit as well, the earlier: text and decimals hold commas. */
const DELIMITERS = ['\t', ';', '|', ','];
/** Rows looked at to find the separator, and how much text they are looked for in. */
const SAMPLE_ROWS = 20;
const SAMPLE_CHARS = 64 * 1024;

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu;
/** Digits with a zero in front (a station "007", a postcode) are a name, not a number. */
const IDENTIFIER = /^[+-]?0\d/u;

export const isNumberCell = (cell: string): boolean => NUMBER.test(cell.trim());

/** Whether a column holds numbers written as names, which must stay as they are written. */
export const holdsIdentifiers = (cells: readonly string[]): boolean =>
  cells.some((cell) => IDENTIFIER.test(cell.trim()) && isNumberCell(cell));

/** The rows of a delimited text (RFC 4180: quotes, doubled quotes, line ends in quotes). */
export function parseDelimited(text: string, delimiter: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
  };
  for (let at = 0; at < text.length && rows.length < limit; at += 1) {
    const character = text[at]!;
    if (quoted) {
      if (character !== '"') cell += character;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (character === '"' && cell === '') quoted = true;
    else if (character === delimiter) {
      row.push(cell);
      cell = '';
    } else if (character === '\n') endRow();
    else if (character !== '\r') cell += character;
  }
  if (rows.length < limit && (cell !== '' || row.length)) endRow();
  return rows;
}

/** The separator that cuts the most rows into as many cells as the first one. */
function findDelimiter(sample: string): string {
  let best = { delimiter: ',', fits: 0, cells: 1 };
  for (const delimiter of DELIMITERS) {
    const rows = parseDelimited(sample, delimiter, SAMPLE_ROWS);
    const cells = rows[0]?.length ?? 0;
    if (cells < 2) continue;
    const fits = rows.filter((row) => row.length === cells).length;
    if (fits > best.fits || (fits === best.fits && cells > best.cells))
      best = { delimiter, fits, cells };
  }
  return best.delimiter;
}

/**
 * The column names in the last comment line, where a file keeps them there
 * (`#CHROM<tab>POS`, `# time,value` as NumPy writes it, `#,name`): as many cells as the
 * first row, and names rather than a row that was commented out. `undefined` when the line
 * is only a comment.
 */
function headerInComment(line: string, first: string[], delimiter: string): string | undefined {
  const marker = COMMENT.exec(line)?.[1];
  if (!marker || first.length < 2) return undefined;
  const text = line.trimStart().slice(marker.length);
  const cells = parseDelimited(text, delimiter, 1)[0] ?? [];
  if (cells.length !== first.length || isNumberCell(cells[0]!)) return undefined;
  const joined = text.startsWith(delimiter) || /^\S/u.test(text);
  if (!joined && (cells.some(isNumberCell) || !first.some(isNumberCell))) return undefined;
  // A first column called `#` is the marker itself; `%` may be part of a name.
  return cells[0] === '' || marker === '%' ? `${marker}${text}` : text.trimStart();
}

export function readDelimitedText(content: string): DelimitedText {
  const text = content.replace(/^\uFEFF/u, '');
  const comments: string[] = [];
  let start = 0;
  let last: { line: string; end: number } | undefined;
  for (let at = 0; at < text.length; ) {
    const newline = text.indexOf('\n', at);
    const end = newline < 0 ? text.length : newline + 1;
    const line = text.slice(at, end).replace(/\r?\n$/u, '');
    if (COMMENT.test(line)) {
      comments.push(line);
      last = { line, end };
    } else if (line.trim()) break;
    at = end;
    start = end;
  }
  // Nothing but comments: there is no table to tell them from, so the text stands as it is.
  if (start >= text.length)
    return { comments: [], delimiter: findDelimiter(text.slice(0, SAMPLE_CHARS)), table: text };
  const table = text.slice(start);
  const sample = table.slice(0, SAMPLE_CHARS);
  const delimiter = findDelimiter(sample);
  const header =
    last?.end === start
      ? headerInComment(last.line, parseDelimited(sample, delimiter, 1)[0] ?? [], delimiter)
      : undefined;
  if (header === undefined) return { comments, delimiter, table };
  return { comments: comments.slice(0, -1), delimiter, table: `${header}\n${table}` };
}
