import { getLocale } from '@weldsuite/i18n';
import { parseCalendarDay } from '@/lib/calendar-day';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { formatWeldbooksDate } from '@/lib/weldbooks/format';
import { getWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/**
 * A stored day (`2027-03-31`, a timestamp or a `Date`) in the person's date
 * format from Settings, else with the month's name in the language of the app:
 * `3/31/2027` leaves the order of day and month to guess. Empty for no date.
 */
export function formatCalendarDay(value: unknown): string {
  const day = parseCalendarDay(value);
  if (!day) return '';
  const { dateLocale, dateFormat } = getWorkspaceFormat();
  return formatWeldbooksDate(day, { locale: dateLocale ?? getIntlLocale(getLocale()), dateFormat, empty: '' });
}
