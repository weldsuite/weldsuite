import { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import { useCalendarEventsRange } from '@/hooks/queries/use-calendar-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate, shortDateTime } from '../list-widget';

/** `yyyy-MM-dd` of a moment in local time, as the calendar's event links take it. */
function localDay(when: string | Date): string {
  const d = new Date(when);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The signed-in member's events from today through the next 7 days, from
 * every calendar they see. Real events, unlike the calendar views above it.
 */
export const weldcalendarUpcomingWidget = listWidget({
  id: 'weldcalendar-upcoming',
  module: 'weldcalendar',
  icon: CalendarDays,
  emptyKind: 'calendar',
  columns: (h) => ({ title: h.event, meta: h.when }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    // Fixed for the widget's life: a new window on every render would refetch endlessly.
    const [from, to] = useMemo(() => {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + 8);
      return [start.toISOString(), end.toISOString()];
    }, []);
    const query = useCalendarEventsRange(from, to);
    const now = Date.now();
    const time = (when: string | Date) => new Date(when).getTime();
    const rows = [...(query.data?.data ?? [])]
      .filter((e) => e.status !== 'cancelled' && time(e.endTime ?? e.startTime) >= now)
      .sort((a, b) => time(a.startTime) - time(b.startTime))
      .slice(0, maxCount)
      .map((e, i) => ({
        id: e.id ?? `${time(e.startTime)}-${i}`,
        title: e.title || t.weldsuiteHome.cards.untitled,
        subtitle: e.location ?? undefined,
        meta: e.allDay ? shortDate(e.startTime) : shortDateTime(e.startTime),
        href: e.id ? `/weldcalendar?date=${localDay(e.startTime)}&eventId=${e.id}` : `/weldcalendar?date=${localDay(e.startTime)}`,
      }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
