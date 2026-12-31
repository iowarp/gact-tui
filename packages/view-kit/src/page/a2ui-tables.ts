import {
  TransportError,
  type ArtifactTableQueryRequest,
  type ArtifactTableQueryResult,
} from '@clio/core/v3';

/**
 * A table a surface names, read in the page. In the app the server answers these queries; a page
 * gets the file's bytes, so it reads a CSV or TSV itself. What needs the server (Parquet, a
 * grouping, a sample of a large table) is refused with what to do instead: the plugin's data
 * function, which has Python, gives the rows.
 */

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;

const refuse = (code: string, message: string) => new TransportError(message, 422, code);

/** The rows of a delimited text (RFC 4180: quotes, doubled quotes, line ends in quotes). */
function parseDelimited(text: string, delimiter: string): string[][] {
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
  for (let at = 0; at < text.length; at += 1) {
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
  if (cell !== '' || row.length) endRow();
  return rows;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu;
const IDENTIFIER = /^[+-]?0\d/u;

/** One column's cells: numbers when each cell is one, booleans when each is, else text. */
function typed(cells: string[]): { type: string; values: Cell[] } {
  const given = cells.filter((cell) => cell !== '');
  const every = (test: (cell: string) => boolean) => given.length > 0 && given.every(test);
  const as = (type: string, read: (cell: string) => Cell) => ({
    type,
    values: cells.map((cell) => (cell === '' ? null : read(cell))),
  });
  // A station "007" is a name, not the number 7.
  if (every((cell) => NUMBER.test(cell) && !IDENTIFIER.test(cell))) return as('double', Number);
  if (every((cell) => /^(?:true|false)$/iu.test(cell)))
    return as('bool', (cell) => cell.toLowerCase() === 'true');
  return as('string', (cell) => cell);
}

const compare = (a: Cell, b: Cell) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));

type Filter = NonNullable<ArtifactTableQueryRequest['filter']>[number];

function matches(row: Row, { column, op, value }: Filter): boolean {
  const cell = row[column] ?? null;
  if (op === 'isnull') return (cell === null) === (value !== false);
  if (cell === null) return false;
  if (op === 'eq') return String(cell) === String(value);
  if (op === 'in') return (value as Cell[]).some((item) => String(item) === String(cell));
  if (op === 'contains')
    return String(cell).toLowerCase().includes(String(value).toLowerCase());
  const [low, high] = value as [Cell, Cell];
  return (low === null || compare(cell, low) >= 0) && (high === null || compare(cell, high) <= 0);
}

/** Answer a table query from the bytes of a CSV or TSV file. */
export function queryDelimited(
  bytes: ArrayBuffer,
  mediaType: string,
  request: ArtifactTableQueryRequest,
): ArtifactTableQueryResult {
  if (!/csv|tab-separated|text\/plain/iu.test(mediaType))
    throw refuse(
      'unsupported_media_type',
      `A page reads CSV tables, not ${mediaType}. Give the rows from a data function.`,
    );
  if (request.aggregate || (request.downsample?.mode ?? 'none') !== 'none')
    throw refuse(
      'validation_error',
      'A page does not group or sample a table. Give the rows from a data function.',
    );
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/u, '');
  const [names = [], ...records] = parseDelimited(text, /tab/iu.test(mediaType) ? '\t' : ',');
  const columns = new Map(
    names.map((name, index) => [name, typed(records.map((record) => record[index] ?? ''))]),
  );
  const asked = request.columns ?? names;
  const missing = [
    ...asked,
    ...(request.filter ?? []).map((filter) => filter.column),
    ...(request.sort ?? []).map((sort) => sort.column),
  ].filter((name) => !columns.has(name));
  if (missing.length)
    throw new TransportError('The table has no such column.', 422, 'columns_not_found', {
      missing: [...new Set(missing)],
    });
  let rows = records.map((_, index) => {
    const row: Row = {};
    for (const [name, { values }] of columns) row[name] = values[index]!;
    return { row, index };
  });
  for (const filter of request.filter ?? []) rows = rows.filter(({ row }) => matches(row, filter));
  const sorts = request.sort ?? [];
  if (sorts.length)
    rows.sort((a, b) => {
      for (const { column, desc } of sorts) {
        const [left, right] = [a.row[column]!, b.row[column]!];
        // A missing value is last whichever way the column is sorted.
        const order =
          left === null || right === null
            ? Number(left === null) - Number(right === null)
            : (desc ? -1 : 1) * compare(left, right);
        if (order) return order;
      }
      return a.index - b.index;
    });
  const matchedRows = rows.length;
  const offset = request.offset ?? 0;
  const shown = rows.slice(offset, offset + request.limit);
  return {
    schema: asked.map((name) => ({ name, type: columns.get(name)!.type })),
    columns: Object.fromEntries(asked.map((name) => [name, shown.map(({ row }) => row[name]!)])),
    totalRows: records.length,
    matchedRows,
    returnedRows: shown.length,
    truncated: offset + shown.length < matchedRows,
    downsample: { mode: 'none' },
    rowKey: { column: '__row', values: shown.map(({ index }) => index) },
  };
}
