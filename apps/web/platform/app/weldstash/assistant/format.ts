/** How the assistant's screens write numbers, money and dates. */
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { formatMoney, formatNumber } from '../lib/numbers';

/** A calendar date (`YYYY-MM-DD`) or a moment, as `8 January`. A date keeps its day in every time zone. */
export function formatDay(value: string, locale: string = getLocale(), month: 'long' | 'short' = 'long'): string {
  const dateOnly = value.length === 10;
  const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month, timeZone: dateOnly ? 'UTC' : undefined }).format(date);
}

export function useStashFormat() {
  // Re-renders when the workspace's number format changes.
  useWorkspaceFormat();
  const locale = getLocale();
  return {
    locale,
    money: (value: number, currency: string) => formatMoney(value, currency, locale),
    number: (value: number) => formatNumber(value, 2, locale),
    day: (value: string) => formatDay(value, locale),
    shortDay: (value: string) => formatDay(value, locale, 'short'),
    plural: (count: number, forms: { one: string; other: string }) => plural(count, forms, locale),
  };
}

export type StashFormat = ReturnType<typeof useStashFormat>;
