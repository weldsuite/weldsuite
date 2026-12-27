/** How the cells and columns of a live table read, on screen and in an export. */

import type { LiveCell, LiveTable, LiveTableColumn } from '@weldsuite/app-api-client/schemas/live-blocks';
import type { Language } from '@/lib/i18n/locales';
import { formatMediumDate, getIntlLocale } from '@/lib/i18n/date-locale';
import { interpolate } from '@/lib/i18n/provider';
import type { LiveBlockStrings, SheetDataStrings } from './strings';

export function isNumeric(column: LiveTableColumn): boolean {
  return column.type === 'number' || column.type === 'currency';
}

/** The column's own name, or the catalog's name for the field. */
export function columnLabel(objectType: string, column: LiveTableColumn, names: SheetDataStrings): string {
  if (column.label !== null) return column.label;
  const fields: Record<string, Record<string, string>> = names.fields;
  return fields[objectType]?.[column.key] ?? column.key;
}

export function formatLiveCell(
  cell: LiveCell,
  column: LiveTableColumn,
  language: Language,
  words: Pick<LiveBlockStrings, 'yes' | 'no'>,
): string {
  if (cell === null || cell === '') return '';
  if (typeof cell === 'boolean') return cell ? words.yes : words.no;
  const locale = getIntlLocale(language);
  if (typeof cell === 'number') {
    const digits = column.type === 'currency' ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 6 };
    return new Intl.NumberFormat(locale, digits).format(cell);
  }
  if (column.type === 'date') {
    // A day without a time: midnight here, or a reader west of UTC sees the day before.
    return formatMediumDate(/^\d{4}-\d{2}-\d{2}$/.test(cell) ? `${cell}T00:00:00` : cell, language) || cell;
  }
  if (column.type === 'datetime') {
    const date = new Date(cell);
    if (Number.isNaN(date.getTime())) return cell;
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }
  return cell;
}

/** A table's header and rows as text. */
export function formatLiveTable(
  table: LiveTable,
  language: Language,
  words: Pick<LiveBlockStrings, 'yes' | 'no'>,
  names: SheetDataStrings,
): { header: string[]; rows: string[][] } {
  return {
    header: table.columns.map((column) => columnLabel(table.objectType, column, names)),
    rows: table.rows.map((row) =>
      table.columns.map((column, i) => formatLiveCell(row.cells[i] ?? null, column, language, words)),
    ),
  };
}

/** Says how many of the rows are shown, or null when that is all of them. */
export function rowsShownNote(table: LiveTable, words: Pick<LiveBlockStrings, 'first' | 'firstOf'>): string | null {
  if (!table.hasMore) return null;
  const shown = table.rows.length;
  return table.totalCount === null
    ? interpolate(words.first, { shown })
    : interpolate(words.firstOf, { shown, total: table.totalCount });
}
