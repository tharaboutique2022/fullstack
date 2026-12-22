import type { Response } from 'express';

export type Cell = string | number | boolean | Date | null | undefined;
export type Column<T> = readonly [header: string, value: (row: T) => Cell];

/**
 * Spreadsheet programs run text that starts with = + - @ (or a tab / carriage return) as a formula, so text
 * from customers or admins gets a leading apostrophe. Real numbers are written as they are.
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(cells: Cell[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

let pageSize = 500;
/** Tests use a small page to prove that a long export is written page by page. */
export function setExportPageSize(size: number) {
  pageSize = size;
}

/**
 * Streams a CSV: one page of rows is fetched, written and flushed at a time, waiting for the client when its
 * connection is slow, so memory use does not depend on how many rows there are.
 */
export async function streamCsv<T>(
  res: Response,
  filename: string,
  columns: ReadonlyArray<Column<T>>,
  fetchPage: (state: { after: T | undefined; offset: number; limit: number }) => Promise<T[]>
): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  const write = async (chunk: string) => {
    if (!res.write(chunk)) await new Promise<void>((resolve) => res.once('drain', resolve));
  };
  await write('\uFEFF' + csvLine(columns.map(([header]) => header)));
  let after: T | undefined;
  for (let offset = 0; ; offset += pageSize) {
    if (res.destroyed) return;
    const rows = await fetchPage({ after, offset, limit: pageSize });
    if (!rows.length) break;
    await write(rows.map((row) => csvLine(columns.map(([, value]) => value(row)))).join(''));
    after = rows[rows.length - 1];
    if (rows.length < pageSize) break;
  }
  res.end();
}
