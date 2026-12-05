import { format, isValid, parse } from 'date-fns';
import { getDateFnsLocale } from '@/lib/i18n/date-locale';
import type { Language } from '@/lib/i18n/locales';

const DISPLAY_PATTERN = 'dd MMMM yyyy';

/** The close date as shown in the text field, in the user's language. */
export function formatDealDate(date: Date | undefined, language: Language): string {
  if (!date) return '';
  return format(date, DISPLAY_PATTERN, { locale: getDateFnsLocale(language) });
}

/** Reads text typed in the field: the localized display format first, then anything `Date` understands (ISO). */
export function parseDealDate(text: string, language: Language): Date | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const locale = getDateFnsLocale(language);
  for (const pattern of [DISPLAY_PATTERN, 'd MMMM yyyy']) {
    const parsed = parse(trimmed, pattern, new Date(), { locale });
    if (isValid(parsed)) return parsed;
  }
  const fallback = new Date(trimmed);
  return isValid(fallback) ? fallback : undefined;
}
