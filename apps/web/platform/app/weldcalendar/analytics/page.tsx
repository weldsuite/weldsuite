import { useMemo } from 'react';
import { CalendarCheck, CalendarDays, CalendarPlus, CalendarX, Clock, Timer } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'calendar.bookings': CalendarPlus,
  'calendar.appointments': CalendarCheck,
  'calendar.booked_minutes': Clock,
  'calendar.cancellation_rate': CalendarX,
  'calendar.events': CalendarDays,
  'calendar.event_minutes': Timer,
};

/**
 * WeldCalendar's Analytics overview (`/weldcalendar/analytics`, ADR EVT-023): what was booked on the booking
 * pages, and the events and time in the calendars the member sees
 * (`GET /api/calendar-analytics/overview`).
 * The rows that arrive with a raw key are named here.
 */
export default function CalendarAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ event_type: ta.rowLabels.eventType }), [ta]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldcalendar"
      apiPrefix="/api/calendar-analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
