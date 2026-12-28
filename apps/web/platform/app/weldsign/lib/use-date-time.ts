import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';

/** Formats an ISO timestamp as a localized date and time ('' for null). */
export function useDateTime(timeStyle: 'short' | 'medium' = 'short'): (iso: string | null) => string {
  return usePreferredDateTime(timeStyle).dateTime;
}
