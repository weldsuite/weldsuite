/** The text of one cost line: what it is, and where it comes from. */

import type { CostLine } from '@weldsuite/app-api-client/domains/project-finance';
import { parseCalendarDay } from '@/lib/calendar-day';
import { useFinanceEnv } from './finance-parts';

/** The day of a cost line (`YYYY-MM-DD`) in the user's language, the same in every time zone. */
export function useCostDay(date: string): string {
  const { intlLocale } = useFinanceEnv();
  const day = parseCalendarDay(date);
  return day ? new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'short', year: 'numeric' }).format(day) : '';
}

/** The title and the line under it, from the line and its source. */
export function useLineText(line: CostLine): { title: string; meta: string } {
  const { copy, format, intlLocale } = useFinanceEnv();
  const day = useCostDay(line.date);
  if (line.source === 'time') {
    return {
      title: format(copy.costs.timeTitle, { week: line.title ?? '' }),
      meta: format(copy.costs.timeMeta, {
        hours: new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(line.hours ?? 0),
        people: line.people ?? 0,
      }),
    };
  }
  return { title: line.title || line.reference || copy.costs.untitled, meta: [line.reference, day].filter(Boolean).join(' · ') };
}
