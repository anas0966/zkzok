/**
 * Reading an import file into a table (P2-10): CSV (UTF-8 with or without a BOM, or
 * Windows-1256 from Excel on Arabic Windows; `,` `;` or tab) or the first
 * sheet of an Excel workbook, as text cells. Formulas are never evaluated (Excel's stored
 * values are read), and a workbook that would unzip past the limit is refused before parsing.
 * @module imports
 */
import { parse } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';
import { ImportError } from './access.ts';
import { IMPORT_LIMITS, type ImportFileType } from './rules.ts';

/** A file as a table: its header row and its data rows, every cell as trimmed text. */
export interface ImportTable {
  readonly headers: string[];
  readonly rows: string[][];
}

/** The ZIP end-of-central-directory signature and the central entry signature. */
const ZIP_END_SIGNATURE = 0x06054b50;
const ZIP_ENTRY_SIGNATURE = 0x02014b50;

/**
 * Adds up how large a ZIP's files are once unzipped, from its central directory, without
 * unzipping anything (a defence against zip bombs).
 *
 * @param bytes - The ZIP file.
 * @returns The total unzipped size in bytes, or `null` when the file is not a ZIP.
 */
export function readZipUnzippedSize(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is at least 22 bytes and sits in the last 64 KiB (its comment is shorter).
  for (let end = bytes.byteLength - 22; end >= Math.max(0, bytes.byteLength - 65_557); end--) {
    if (view.getUint32(end, true) !== ZIP_END_SIGNATURE) continue;
    const entries = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    let total = 0;
    for (let i = 0; i < entries; i++) {
      if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== ZIP_ENTRY_SIGNATURE) {
        return null;
      }
      total += view.getUint32(offset + 24, true);
      offset +=
        46 +
        view.getUint16(offset + 28, true) +
        view.getUint16(offset + 30, true) +
        view.getUint16(offset + 32, true);
    }
    return total;
  }
  return null;
}

/**
 * Turns one Excel cell into text: dates as `YYYY-MM-DD`, numbers as written.
 *
 * @param value - The cell.
 * @returns Its text.
 */
function convertCellToText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * Checks a parsed table against the limits and tidies it: trimmed cells, rows as wide as the
 * header, empty rows dropped.
 *
 * @param raw - Rows as parsed, the first being the header.
 * @returns The table.
 * @throws ImportError `INVALID_FILE` (`empty`, `too_many_rows`, `too_many_columns`, `too_large`).
 */
function normalizeTable(raw: readonly (readonly string[])[]): ImportTable {
  const [first, ...rest] = raw;
  const headers = (first ?? []).map((cell) => cell.trim());
  while (headers.length > 0 && headers[headers.length - 1] === '') headers.pop();
  if (headers.length === 0) throw new ImportError('INVALID_FILE', 'empty');
  if (headers.length > IMPORT_LIMITS.maxColumns) {
    throw new ImportError('INVALID_FILE', 'too_many_columns');
  }
  const rows = rest
    .map((row) => headers.map((_, index) => (row[index] ?? '').trim()))
    .filter((row) => row.some((cell) => cell !== ''));
  if (rows.length === 0) throw new ImportError('INVALID_FILE', 'empty');
  if (rows.length > IMPORT_LIMITS.maxRows) throw new ImportError('INVALID_FILE', 'too_many_rows');
  if (rows.some((row) => row.some((cell) => cell.length > IMPORT_LIMITS.maxCellLength))) {
    throw new ImportError('INVALID_FILE', 'too_large');
  }
  return { headers, rows };
}

/**
 * Picks the delimiter of a CSV file from its header line: the most frequent of `,` `;` and
 * tab outside quotes (one per file, so a `;` file keeps its decimal commas).
 *
 * @param text - The file's text.
 * @returns The delimiter.
 */
export function detectCsvDelimiter(text: string): string {
  const header = (text.split(/\r?\n/u)[0] ?? '').replace(/"[^"]*"/gu, '');
  const counts = [',', ';', '\t'].map((delimiter) => ({
    delimiter,
    count: header.split(delimiter).length - 1,
  }));
  return counts.reduce((best, entry) => (entry.count > best.count ? entry : best)).delimiter;
}

/** A decoder that refuses bytes that are not valid UTF-8, instead of replacing them. */
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The code page Excel on Arabic Windows saves CSV files in. */
const ARABIC_WINDOWS = new TextDecoder('windows-1256');

/**
 * Decodes a CSV file (P2-12): UTF-8 (with or without a BOM) when the bytes are valid UTF-8,
 * else Windows-1256, the code page of Excel on Arabic Windows. Plain ASCII reads the same
 * either way, so UTF-8 comes first; no other encoding is guessed.
 *
 * @param bytes - The file.
 * @returns Its text.
 */
export function decodeImportText(bytes: Uint8Array): string {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return ARABIC_WINDOWS.decode(bytes);
  }
}

/**
 * Reads an import file into a table.
 *
 * @param bytes - The file.
 * @param type - `csv` or `xlsx`.
 * @returns The header row and the data rows.
 * @throws ImportError `INVALID_FILE` when it cannot be read or breaks a limit.
 */
export async function readImportTable(
  bytes: Uint8Array,
  type: ImportFileType,
): Promise<ImportTable> {
  if (bytes.byteLength > IMPORT_LIMITS.maxBytes) throw new ImportError('INVALID_FILE', 'too_large');
  if (type === 'csv') {
    let raw: string[][];
    try {
      const text = decodeImportText(bytes);
      raw = parse(text, {
        bom: true,
        delimiter: detectCsvDelimiter(text.replace(/^\uFEFF/u, '')),
        relax_column_count: true,
        relax_quotes: true,
        skip_empty_lines: true,
        max_record_size: IMPORT_LIMITS.maxCellLength * IMPORT_LIMITS.maxColumns,
      });
    } catch {
      throw new ImportError('INVALID_FILE', 'unreadable');
    }
    return normalizeTable(raw);
  }
  const unzipped = readZipUnzippedSize(bytes);
  if (unzipped === null) throw new ImportError('INVALID_FILE', 'unreadable');
  if (unzipped > IMPORT_LIMITS.maxUnzippedBytes) throw new ImportError('INVALID_FILE', 'too_large');
  let sheet: unknown[][];
  try {
    sheet = await readSheet(Buffer.from(bytes), { parseNumber: (text) => text, trim: true });
  } catch {
    throw new ImportError('INVALID_FILE', 'unreadable');
  }
  return normalizeTable(sheet.map((row) => row.map(convertCellToText)));
}
