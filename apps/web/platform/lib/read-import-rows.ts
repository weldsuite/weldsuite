/**
 * Reading an uploaded CSV/Excel file into rows for an importer.
 *
 * Every cell comes back as text the way the file holds it. SheetJS would
 * otherwise turn number-like CSV text into numbers and print them back in
 * Excel's General format: `007` became `7`, `+31612345678` lost its plus, and
 * `+919740822531` became `9.19741E+11`.
 */

import * as XLSX from 'xlsx';

/** First sheet of a CSV/Excel file as one object per row, keyed by header. */
export function readImportRows(data: ArrayBuffer | Uint8Array): Record<string, unknown>[] {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  // `raw` keeps CSV/TSV cells as the text in the file; it has no effect on .xlsx.
  const wb = XLSX.read(bytes, { type: 'array', raw: true, cellDates: true, cellNF: false, cellText: false });
  const sheet = wb.Sheets[wb.SheetNames[0]!];
  if (!sheet) throw new Error('The file contains no sheets');
  keepExactText(sheet);
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    raw: false,
    defval: '',
    blankrows: false,
  });
}

/**
 * The text of the cells Excel stores as a number or a date.
 *
 * A whole number (a phone or an ID) is printed in General format, which
 * shortens 12+ digits to `9.19741E+11`: it gets its exact digits. A date is
 * printed as `3/15/23`, whatever format the cell has, which the server cannot
 * read: it gets the ISO form. Decimals print as before.
 */
function keepExactText(sheet: XLSX.WorkSheet): void {
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    const c = cell as XLSX.CellObject;
    if (c.t === 'n' && Number.isSafeInteger(c.v)) c.w = String(c.v);
    if (c.t === 'd' && c.v instanceof Date && !Number.isNaN(c.v.getTime())) c.w = isoText(c.v);
  }
}

/** `2026-05-01`, or `2026-05-01 14:30` for a cell with a time. The cell's date holds the sheet's own clock in UTC. */
function isoText(value: Date): string {
  // Excel stores a time as a fraction of a day, which can land just off the minute.
  const iso = new Date(Math.round(value.getTime() / 1000) * 1000).toISOString();
  const [day, time] = [iso.slice(0, 10), iso.slice(11, 19)];
  if (time === '00:00:00') return day;
  return `${day} ${time.endsWith(':00') ? time.slice(0, 5) : time}`;
}
