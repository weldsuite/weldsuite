import { formatLocalized } from '@/lib/i18n/date-locale';

/** A moment in a table or log, date first and in the language's own order ("Dec 27, 5:15 PM", "27 dec 17:15"), with the year only for another year. */
export function formatDateTimeNow(date: Date): string {
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return formatLocalized(date, thisYear ? 'MMM d, h:mm a' : 'MMM d, yyyy, h:mm a');
}
