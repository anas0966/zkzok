/**
 * CSV exports of the admin (team 09, activity log 86): safe cells and a download.
 * @module admin
 */

/** Lets spreadsheets read the CSV as UTF-8 (Arabic names). */
const CSV_BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/**
 * Quotes one CSV cell, neutralising spreadsheet formulas (a cell starting with = + - @).
 *
 * @param value - The text.
 * @returns The quoted cell.
 */
function formatCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Builds a CSV document from a heading row and data rows.
 *
 * @param headings - Column titles, in the admin's language.
 * @param rows - The cells, row by row.
 * @returns The CSV text, with a BOM so spreadsheets read Arabic correctly.
 */
export function buildCsv(
  headings: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const lines = [headings, ...rows].map((row) => row.map(formatCsvCell).join(','));
  return `${CSV_BYTE_ORDER_MARK}${lines.join('\r\n')}\r\n`;
}

/**
 * Offers a CSV file to the browser's downloads.
 *
 * @param name - The file name.
 * @param text - Its content.
 * @returns Nothing.
 */
export function downloadCsvFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
