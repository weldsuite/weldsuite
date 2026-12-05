import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';

export type {
  CalendarEvent,
  BookingPage,
  WeeklyAvailability,
  TimeRange,
  BookingQuestion,
  TimeSlot,
  Booking,
} from '@/hooks/queries/use-calendar-queries';

export const DEFAULT_AVAILABILITY: import('@/hooks/queries/use-calendar-queries').WeeklyAvailability = {
  monday: [{ start: '09:00', end: '17:00' }],
  tuesday: [{ start: '09:00', end: '17:00' }],
  wednesday: [{ start: '09:00', end: '17:00' }],
  thursday: [{ start: '09:00', end: '17:00' }],
  friday: [{ start: '09:00', end: '17:00' }],
  saturday: [],
  sunday: [],
};

export const DURATION_OPTIONS = [
  { value: 15 },
  { value: 30 },
  { value: 45 },
  { value: 60 },
  { value: 90 },
  { value: 120 },
] as const;

/** "15 minutes", "1.5 hours", ... in the UI language ("15 min" with `short`). */
export function formatDurationMinutes(minutes: number, unitDisplay: 'long' | 'short' = 'long'): string {
  const useHours = minutes >= 60 && minutes % 30 === 0;
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'unit',
    unit: useHours ? 'hour' : 'minute',
    unitDisplay,
  }).format(useHours ? minutes / 60 : minutes);
}

/** `labelKey` indexes `weldcalendar.bookingPreview`; WeldMeet is a product name. */
export const LOCATION_TYPE_OPTIONS = [
  { labelKey: 'inPerson', value: 'in-person' },
  { labelKey: 'phoneCall', value: 'phone' },
  { labelKey: 'weldmeet', value: 'video' },
] as const;
