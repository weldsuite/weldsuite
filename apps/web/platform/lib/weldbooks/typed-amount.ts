/**
 * Amounts typed in a WeldBooks field, in the notation its screens print:
 * `1.234,56` with a Dutch company, `1,234.56` with an American one. The other
 * notation is read as well where it can only mean one thing (`1234.56`).
 */
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { numberFieldText, parseLocaleNumber } from '@/lib/i18n/parse-number';
import { getWorkspaceFormat } from './workspace-format';

/** The locale amounts are printed in: the company's, else the language of the screen. */
function amountLocale(): string {
  return getWorkspaceFormat().moneyLocale ?? getIntlLocale(getLocale());
}

/** The number typed; null when it isn't one (an empty field included). */
export function parseTypedNumber(text: string): number | null {
  return parseLocaleNumber(text, amountLocale());
}

/** A stored number as its field starts out; empty for none. */
export function typedNumberText(value: number | string | null | undefined): string {
  return numberFieldText(value, amountLocale());
}

/** Whole cents as an amount field starts out, with both decimals: `3750,00` with a Dutch company. */
export function typedCentsText(cents: number): string {
  if (!Number.isFinite(cents)) return '';
  return new Intl.NumberFormat(amountLocale(), {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/** The amount typed in whole cents; NaN when it isn't an amount or has more than two decimals. */
export function typedCents(text: string): number {
  const value = parseTypedNumber(text);
  if (value === null) return Number.NaN;
  const cents = Math.round(value * 100);
  return Math.abs(value * 100 - cents) < 1e-6 * Math.max(1, Math.abs(value)) ? cents : Number.NaN;
}
