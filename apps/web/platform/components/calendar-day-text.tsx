import { formatCalendarDay } from '@/lib/i18n/calendar-day-format';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/** A stored day in the date format chosen in Settings; redraws when that format arrives. */
export function CalendarDayText({ value, className }: Readonly<{ value: unknown; className?: string }>) {
  useWorkspaceFormat();
  const text = formatCalendarDay(value);
  return text ? <span className={className ?? 'tabular-nums'}>{text}</span> : null;
}
