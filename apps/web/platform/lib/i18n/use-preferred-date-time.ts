import { useMemo } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { isExplicitDatePattern } from '@/lib/weldbooks/format';
import { useWorkspaceFormat, type WorkspaceFormat } from '@/lib/weldbooks/workspace-format';

type Moment = string | number | Date | null | undefined;

export interface PreferredDateTime {
  /** The day of a moment, in local time; '' for a missing or invalid value. */
  date: (value: Moment) => string;
  /** The day and the time of a moment, in local time; '' for a missing or invalid value. */
  dateTime: (value: Moment) => string;
}

/**
 * The `Intl` options for the user's clock preference. `12h` is what the
 * column holds for someone who never chose, so it leaves the clock to the
 * locale; `24h` is a choice.
 */
export function clockOptions(timeFormat: string | null | undefined): { hourCycle?: 'h23' } {
  return timeFormat === '24h' ? { hourCycle: 'h23' } : {};
}

function toDate(value: Moment): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats moments by the user's date and clock preferences, else as `fallbackLocale` writes them. */
export function createPreferredDateTime(
  { dateLocale, dateFormat, timeFormat }: WorkspaceFormat,
  fallbackLocale: string,
  timeStyle: 'short' | 'medium' = 'short',
): PreferredDateTime {
  const locale = dateLocale ?? fallbackLocale;
  const clock = clockOptions(timeFormat);
  const seconds = timeStyle === 'medium' ? ({ second: '2-digit' } as const) : {};
  const dayFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const bothFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle, ...clock });
  const timeOnly = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...seconds, ...clock });
  const pattern = isExplicitDatePattern(dateFormat) ? dateFormat : null;

  const day = (date: Date) =>
    pattern
      ? pattern
          .replace('YYYY', String(date.getFullYear()))
          .replace('MM', String(date.getMonth() + 1).padStart(2, '0'))
          .replace('DD', String(date.getDate()).padStart(2, '0'))
      : dayFormat.format(date);

  return {
    date: (value) => {
      const date = toDate(value);
      return date ? day(date) : '';
    },
    dateTime: (value) => {
      const date = toDate(value);
      if (!date) return '';
      return pattern ? `${day(date)} ${timeOnly.format(date)}` : bothFormat.format(date);
    },
  };
}

/** {@link createPreferredDateTime} for the signed-in user, in the UI language. */
export function usePreferredDateTime(timeStyle: 'short' | 'medium' = 'short'): PreferredDateTime {
  const { language } = useI18n();
  const format = useWorkspaceFormat();
  return useMemo(() => createPreferredDateTime(format, getIntlLocale(language), timeStyle), [format, language, timeStyle]);
}
