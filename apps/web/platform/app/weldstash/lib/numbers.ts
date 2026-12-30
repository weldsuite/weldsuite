/**
 * Number helpers for the WeldStash screens. The API sends numeric columns as
 * text (`"12.5000"`), the way Drizzle returns them; every display and every
 * sum goes through `toNumber` first.
 *
 * Amounts and dates follow the format the app root publishes (the legal
 * entity's locale, the user's date format), like the rest of the platform; the
 * `locale` argument is the fallback until one is. A component that formats
 * calls `useWorkspaceFormat()` to re-render when it changes.
 */

import { formatWeldbooksDate } from '@/lib/weldbooks/format';
import { getWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/** A numeric column as the API sends it: text (`"12.5000"`), a number, or nothing. */
export type NumericValue = string | number | null | undefined;

/** A numeric column value as a number: null, undefined and unparsable text read as 0. */
export function toNumber(value: NumericValue): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Like `toNumber`, but null stays null (a missing value is not zero). */
export function toNumberOrNull(value: NumericValue): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** An amount in a currency, e.g. `€ 1.234,50`. Falls back to a plain number for an unknown currency code. */
export function formatMoney(
  value: NumericValue,
  currency: string | null | undefined,
  locale?: string,
): string {
  const n = toNumber(value);
  const moneyLocale = getWorkspaceFormat().moneyLocale ?? locale;
  if (currency) {
    try {
      return new Intl.NumberFormat(moneyLocale, { style: 'currency', currency }).format(n);
    } catch {
      // An unknown currency code: show the code next to a plain number.
      return `${currency} ${n.toFixed(2)}`;
    }
  }
  return new Intl.NumberFormat(moneyLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

/** A quantity or count with at most `digits` decimals and no trailing zeros. */
export function formatNumber(value: NumericValue, digits = 1, locale?: string): string {
  const n = toNumberOrNull(value);
  if (n === null) return '';
  return new Intl.NumberFormat(getWorkspaceFormat().moneyLocale ?? locale, { maximumFractionDigits: digits }).format(n);
}

/** The date part of an ISO timestamp (`2026-11-18T10:00:00Z` -> `2026-11-18`), or null. */
export function isoDatePart(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/**
 * A date or timestamp for display; empty for a missing or invalid value. A date
 * the API sends as midnight UTC stays on its own day in every time zone.
 */
export function formatDate(value: string | null | undefined, locale?: string): string {
  const { dateLocale, dateFormat } = getWorkspaceFormat();
  return formatWeldbooksDate(value, { locale: dateLocale ?? locale, dateFormat, empty: '' });
}

/**
 * The number of pieces in what someone says: "make it 1,200" is 1200, however
 * their language groups the digits. `null` without a whole number above 0.
 */
export function quantityIn(text: string): number | null {
  const [found] = /\d+(?:[.,\s]\d+)*/.exec(text) ?? [];
  if (!found) return null;
  const grouped = /^\d{1,3}(?:[.,\s]\d{3})+$/.test(found);
  const value = Number(grouped ? found.replaceAll(/\D/g, '') : found.replace(',', '.'));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
