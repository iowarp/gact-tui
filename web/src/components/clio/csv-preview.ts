import { t } from '@lingui/core/macro';
import Papa from 'papaparse';
import { PREVIEW_ROW_LIMIT } from '@/lib/runtime-limits';
import type { ClioDataRow } from '@clio/view-kit/a2ui/data-table';
import {
  holdsIdentifiers,
  isNumberCell,
  readDelimitedText,
} from '@clio/view-kit/a2ui/delimited-text';

export interface CsvPreview {
  columns: string[];
  rows: ClioDataRow[];
  errors: string[];
  truncated: boolean;
  /** The comment lines before the table, as the file has them. */
  comments: string[];
}

/** Parses a bounded, typed sample of a delimited text file for the shared data grid. */
export function parseCsvPreview(content: string): CsvPreview {
  const { comments, delimiter, table } = readDelimitedText(content);
  const result = Papa.parse<Record<string, string>>(table, {
    delimiter,
    header: true,
    preview: PREVIEW_ROW_LIMIT + 1,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim(),
  });
  const columns = result.meta.fields ?? [];
  const rows: ClioDataRow[] = result.data.slice(0, PREVIEW_ROW_LIMIT);
  for (const column of columns) {
    // A short row lacks its last cells.
    const cells = rows.map((row) => String(row[column] ?? ''));
    const names = holdsIdentifiers(cells);
    rows.forEach((row, index) => {
      const cell = cells[index]!;
      const number = Number(cell);
      // Digits beyond what a number holds exactly stay as written.
      const exact = Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER;
      row[column] = cell === '' ? null : !names && isNumberCell(cell) && exact ? number : cell;
    });
  }
  const errors = result.errors.slice(0, 3).map((error) => {
    const message = error.message;
    if (error.row === undefined) return `${message}.`;
    const row = error.row + 1;
    return t`${message} (row ${row}).`;
  });
  return {
    columns,
    rows,
    errors,
    truncated: result.data.length > PREVIEW_ROW_LIMIT || result.meta.truncated,
    comments,
  };
}
