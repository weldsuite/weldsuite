/** Leave → Calendar: a month grid of approved and pending leave. */

import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import type { HrLeaveRequest } from '@weldsuite/app-api-client/domains/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { useHrLeaveRequests } from '@/hooks/queries/use-weldhr-queries';
import { errorMessage, todayIso } from '../../components/shared';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { HrTabCalendarSkeleton } from '../../skeletons';

function monthBounds(anchor: string) {
  const [year, month] = anchor.split('-').map(Number) as [number, number];
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { first, last, firstIso: iso(first), lastIso: iso(last), year, month };
}

function shiftMonth(anchor: string, delta: number): string {
  const [year, month] = anchor.split('-').map(Number) as [number, number];
  const d = new Date(year, month - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const WEEKDAY_LABELS_START = 1; // Monday-first grid

/** Header dates for a Monday-first week: 1–7 January 2024 runs Monday to Sunday. */
const WEEKDAY_HEADERS = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i));

/** "+2 more": opens the whole list of who is off that day, and with what leave. */
function DayLeavePopover({ date, entries, extra }: Readonly<{ date: string; entries: HrLeaveRequest[]; extra: number }>) {
  const t = useTranslations();
  const day = new Date(`${date}T12:00:00`).toLocaleDateString(getIntlLocale(getLocale()), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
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
          {entries.map((entry) => {
            const type = entry.leaveTypeName ?? t('weldhr.attendance.schedule.timeOff.leave');
            return (
              <li key={entry.id} className="flex items-start gap-2 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.leaveTypeColor ?? '#94a3b8' }} />
                <span className="min-w-0">
                  <span className="block truncate">{entry.employeeName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {entry.status === 'pending' ? t('weldhr.attendance.schedule.timeOff.requested', { type }) : type}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function CalendarTab() {
  const t = useTranslations();
  const [anchor, setAnchor] = useState(() => todayIso().slice(0, 7));
  const { first, lastIso, firstIso, year, month } = monthBounds(anchor);

  const { data: requests, isLoading, error } = useHrLeaveRequests({ status: 'approved,pending', from: firstIso, to: lastIso });

  const cells = useMemo(() => {
    const daysInMonth = new Date(year, month, 0).getDate();
    const leadingBlank = (first.getDay() - WEEKDAY_LABELS_START + 7) % 7;
    const out: Array<{ key: string; date: string | null; day: number | null }> = [];
    for (let i = 0; i < leadingBlank; i++) out.push({ key: `blank-${i}`, date: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      out.push({ key: date, date, day: d });
    }
    return out;
  }, [year, month, first]);

  function leaveOn(date: string) {
    return (requests ?? []).filter((r) => r.startDate <= date && r.endDate >= date);
  }

  const today = todayIso();

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label={t('weldhr.leave.calendar.prevMonth')} onClick={() => setAnchor((a) => shiftMonth(a, -1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="sm" onClick={() => setAnchor(todayIso().slice(0, 7))}>
          {t('weldhr.leave.calendar.today')}
        </Button>
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label={t('weldhr.leave.calendar.nextMonth')} onClick={() => setAnchor((a) => shiftMonth(a, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <span className="ml-2 text-sm font-medium">
          {first.toLocaleDateString(getIntlLocale(getLocale()), { month: 'long', year: 'numeric' })}
        </span>
      </div>

      <ErrorBanner error={error ? errorMessage(error, t('weldhr.leave.calendar.loadFailed')) : null} />

      {isLoading ? (
        <HrTabCalendarSkeleton />
      ) : (
        // On the page background, not a card's lighter surface (it stood out in dark mode).
        <div className="overflow-hidden rounded-lg border border-border bg-background">
          <div className="grid grid-cols-7 border-b bg-muted/50 text-xs font-medium text-muted-foreground">
            {WEEKDAY_HEADERS.map((date) => (
              <div key={date.getDay()} className="px-2 py-1.5">
                {date.toLocaleDateString(getIntlLocale(getLocale()), { weekday: 'short' })}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((cell) => {
              const entries = cell.date ? leaveOn(cell.date) : [];
              const shown = entries.slice(0, 3);
              const extra = entries.length - shown.length;
              return (
                <div
                  key={cell.key}
                  className={`min-h-24 border-b border-r p-1.5 last:border-r-0 ${cell.date === today ? 'bg-primary/5' : ''}`}
                >
                  {cell.day && (
                    <>
                      <p className="mb-1 text-xs text-muted-foreground">{cell.day}</p>
                      <div className="space-y-0.5">
                        {shown.map((entry) => (
                          <div
                            key={entry.id}
                            className="truncate rounded px-1 py-0.5 text-[11px]"
                            style={{ backgroundColor: `${entry.leaveTypeColor ?? '#94a3b8'}22`, color: entry.leaveTypeColor ?? undefined }}
                            title={`${entry.employeeName} · ${entry.leaveTypeName ?? ''}`}
                          >
                            {entry.employeeName}
                          </div>
                        ))}
                        {extra > 0 && cell.date && <DayLeavePopover date={cell.date} entries={entries} extra={extra} />}
                        {entries.length === 0 && cell.date && <p className="text-[11px] text-muted-foreground/50">·</p>}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
