/** Leave → Calendar: a month grid of approved and requested leave, in the look of the attendance schedule's month. */

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getLocale } from '@weldsuite/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { useTranslations } from '@weldsuite/i18n/client';
import { TODAY_BLUE } from '@/app/weldcalendar/components/calendar-shared';
import { useHrLeaveRequests } from '@/hooks/queries/use-weldhr-queries';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { cn } from '@/lib/utils';
import { errorMessage, todayIso } from '../../components/shared';
import { HrTabCalendarSkeleton } from '../../skeletons';
import { monthGridWeeks, stepAnchor, timeOffColor, timeOffCovers, toTimeOff, type TimeOff } from '../../attendance/components/schedule-model';
import { TimeOffBar, useTimeOffText } from '../../attendance/components/schedule-parts';

/** Someone's leave, as the schedule draws it: dashed while it waits for approval. */
type LeaveEntry = TimeOff & { employeeName: string };

/** Bars a day shows before "+N more". */
const MAX_SHOWN = 3;

function inWords(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(getIntlLocale(getLocale()), options);
}

/** "+2 more": opens the whole list of who is off that day, and with what leave. */
function DayLeavePopover({ date, entries, extra }: Readonly<{ date: string; entries: LeaveEntry[]; extra: number }>) {
  const t = useTranslations();
  const timeOffText = useTimeOffText();
  const day = inWords(date, { weekday: 'long', day: 'numeric', month: 'long' });
  const more = t('weldhr.leave.calendar.more', { count: extra });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${more}, ${day}`}
          className="block w-full truncate rounded px-1 py-0.5 text-left text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {more}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} className="w-64 p-3" aria-label={day}>
        <p className="mb-2 text-sm font-medium">{day}</p>
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-2 text-sm">
              <span
                className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', entry.pending && 'border border-dashed')}
                style={entry.pending ? { borderColor: timeOffColor(entry) } : { backgroundColor: timeOffColor(entry) }}
              />
              <span className="min-w-0">
                <span className="block truncate">{entry.employeeName}</span>
                <span className="block truncate text-xs text-muted-foreground">{timeOffText(entry).label}</span>
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function DayCell({ day, inMonth, entries }: Readonly<{ day: string; inMonth: boolean; entries: LeaveEntry[] }>) {
  const timeOffText = useTimeOffText();
  const isToday = day === todayIso();
  const shown = entries.slice(0, MAX_SHOWN);
  const extra = entries.length - shown.length;
  return (
    <div className={cn('min-w-0 overflow-hidden border-r border-border p-1.5 last:border-r-0', !inMonth && 'bg-muted/50')}>
      <div className="flex justify-end">
        <time
          dateTime={day}
          aria-current={isToday ? 'date' : undefined}
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-sm font-medium',
            isToday && 'font-semibold',
            !inMonth && 'text-muted-foreground',
          )}
          style={isToday ? { color: TODAY_BLUE } : undefined}
        >
          {Number(day.slice(8))}
        </time>
      </div>
      <div className="mt-1 space-y-1">
        {shown.map((entry) => (
          <TimeOffBar
            key={entry.id}
            item={entry}
            label={entry.employeeName}
            title={`${entry.employeeName} · ${timeOffText(entry).title}`}
            className="h-5"
          />
        ))}
        {extra > 0 && <DayLeavePopover date={day} entries={entries} extra={extra} />}
      </div>
    </div>
  );
}

export function CalendarTab() {
  const t = useTranslations();
  const [anchor, setAnchor] = useState(todayIso);
  const month = anchor.slice(0, 7);
  const weeks = monthGridWeeks(anchor);

  // Every day in the grid, so the days of the months either side show their leave too.
  const { data: requests, isLoading, error } = useHrLeaveRequests({
    status: 'approved,pending',
    from: weeks[0]![0]!,
    to: weeks.at(-1)!.at(-1)!,
  });
  const leave = useMemo<LeaveEntry[]>(() => {
    const names = new Map((requests ?? []).map((request) => [request.id, request.employeeName]));
    return toTimeOff(requests ?? [], []).map((item) => ({ ...item, employeeName: names.get(item.id) ?? '' }));
  }, [requests]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="z-10 flex shrink-0 items-center justify-between gap-2 border-b bg-background px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-1 md:gap-2">
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t('weldhr.leave.calendar.prevMonth')} onClick={() => setAnchor(stepAnchor(anchor, 'month', -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t('weldhr.leave.calendar.nextMonth')} onClick={() => setAnchor(stepAnchor(anchor, 'month', 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <h2 className="ml-1 min-w-0 -translate-y-[1px] truncate whitespace-nowrap text-[18px] font-semibold">
            {inWords(anchor, { month: 'long', year: 'numeric' })}
          </h2>
        </div>
        {month !== todayIso().slice(0, 7) && (
          <Button variant="outline" size="sm" className="shrink-0 shadow-none" onClick={() => setAnchor(todayIso())}>
            {t('weldhr.leave.calendar.today')}
          </Button>
        )}
      </div>

      <ErrorBanner className="m-4" error={error ? errorMessage(error, t('weldhr.leave.calendar.loadFailed')) : null} />

      {isLoading ? (
        <HrTabCalendarSkeleton />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          <div className="grid shrink-0 grid-cols-7 border-b border-border">
            {weeks[0]!.map((day) => (
              <div
                key={day}
                className="border-r border-border py-2 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground last:border-r-0"
              >
                {inWords(day, { weekday: 'short' })}
              </div>
            ))}
          </div>
          <div className="grid flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(116px, auto))` }}>
            {weeks.map((week) => (
              <div key={week[0]} className="grid grid-cols-7 border-b border-border last:border-b-0">
                {week.map((day) => (
                  <DayCell
                    key={day}
                    day={day}
                    inMonth={day.startsWith(month)}
                    entries={leave.filter((entry) => timeOffCovers(entry, day))}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
