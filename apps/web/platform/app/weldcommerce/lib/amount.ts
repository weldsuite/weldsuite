/**
 * Amounts as people type them. The API takes a decimal string with a point
 * and at most two decimals; a person writes `12,50` or `1.234,50`, the way
 * the screens show amounts.
 */

import { getLocale } from '@/lib/i18n';
import { parseLocaleNumber } from '@/lib/i18n/parse-number';
import { getWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/** An amount the API takes. */
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

function amountLocale(): string {
  return getWorkspaceFormat().moneyLocale ?? getLocale();
}

/** One separator with three digits after it: three decimals to one person, a thousand to another. */
const AMBIGUOUS = /^\d+\.\d{3}$/;

/**
 * An amount as typed, as the API takes it: "12,50" is written "12.50" and
 * "1.234,50" is "1234.50". What isn't an amount for certain ("1,555" is 1.555
 * or 1555) comes back in a form that `MONEY_PATTERN` refuses, never guessed.
 */
export function amountText(value: string): string {
  const typed = value.trim().replace(',', '.');
  if (typed === '' || MONEY_PATTERN.test(typed) || AMBIGUOUS.test(typed)) return typed;
  const read = parseLocaleNumber(value, amountLocale());
  return read === null ? value.trim() : String(read);
}

/** `amountText`, with null for a blank field. */
export function amountOrNull(value: string): string | null {
  return amountText(value) || null;
}

/** An amount as a field's hint shows it, in the notation of the amounts on screen: "6,95". */
export function amountHint(value: string | number): string {
  return new Intl.NumberFormat(amountLocale(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(Number(value));
}
