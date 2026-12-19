/**
 * Reading a redirects file in the browser (P3-06d, screen 97): two columns, the old path and
 * its target, in a CSV with `,` `;` or tab, quoted cells, a BOM and a heading row or not. The
 * platform checks every row; this only splits the file and keeps it within the import limit.
 * @module admin
 */
import type { RedirectInput } from './redirects-api.ts';

/** The most rows one file may import (`REDIRECT_LIMITS.importRows`). */
export const REDIRECT_IMPORT_ROWS = 1000;

/** A file's rows, or why it cannot be imported. */
export type RedirectCsvResult =
  | {
      readonly rows: readonly RedirectInput[];
      readonly problem: null;
      /** Lines before the first row (1 after a heading), to name a refused row's file line. */
      readonly lineOffset: number;
    }
  | { readonly rows: readonly []; readonly problem: 'empty' | 'tooMany'; readonly lineOffset: 0 };

/**
 * Splits CSV text into rows of cells: a quoted cell may hold the delimiter, a line break and
 * doubled quotes.
 *
 * @param text - The file's text, without its BOM.
 * @param delimiter - The cell separator.
 * @returns The rows, empty lines dropped.
 */
export function splitCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"' && text.charAt(index + 1) === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text.charAt(index + 1) === '\n') index++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

/**
 * Reads a redirects file: the first two cells of each row are the old path and the target; a
 * first row whose first cell is not a path (`/…`) is a heading and is skipped.
 *
 * @param text - The file's text.
 * @returns The rows, or why not: no rows, or more than one file may import.
 * @see splitCsvRows - the cells.
 * @see importStoreRedirects - where the rows go.
 */
export function readRedirectCsv(text: string): RedirectCsvResult {
  const body = text.replace(/^\uFEFF/u, '');
  const firstLine = (body.split(/\r?\n/u)[0] ?? '').replace(/"[^"]*"/gu, '');
  // The most frequent separator on the first line (a `;` file from Excel, or tabs).
  const delimiter = [',', ';', '\t'].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
  );
  const cells = splitCsvRows(body, delimiter).map((row) => row.map((value) => value.trim()));
  const lineOffset = cells[0] && !cells[0][0]?.startsWith('/') ? 1 : 0;
  const rowCells = cells.slice(lineOffset);
  if (rowCells.length === 0) return { rows: [], problem: 'empty', lineOffset: 0 };
  if (rowCells.length > REDIRECT_IMPORT_ROWS)
    return { rows: [], problem: 'tooMany', lineOffset: 0 };
  return {
    rows: rowCells.map((row) => ({ from: row[0] ?? '', to: row[1] ?? '' })),
    problem: null,
    lineOffset,
  };
}
