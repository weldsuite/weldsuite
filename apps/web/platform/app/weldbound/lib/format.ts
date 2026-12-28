import { useCallback, useMemo } from 'react';
import { isApiError } from '@weldsuite/api-client';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';

/** Fills `{name}` placeholders: `fill('Row {row}', { row: 3 })`. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
  );
}

/** The API's message for a failed call, or `fallback` when there is none. */
export function boundErrorMessage(error: unknown, fallback: string): string {
  if (isApiError(error) && error.message.trim() !== '') return error.message;
  return fallback;
}

export function isNotFoundError(error: unknown): boolean {
  return isApiError(error) && error.status === 404;
}

/** Dates, times and numbers in the format and language chosen in Settings. */
export function useBoundFormat() {
  const { intlLocale } = useDateLocale();
  const { date, dateTime } = usePreferredDateTime();
  const numberFormat = useMemo(() => new Intl.NumberFormat(intlLocale), [intlLocale]);

  const number = useCallback((value: number) => numberFormat.format(value), [numberFormat]);

  return { date, dateTime, number };
}
