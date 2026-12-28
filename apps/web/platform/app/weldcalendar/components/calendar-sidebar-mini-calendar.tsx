import { useState, useMemo, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';

import { buildMonthGrid, orderWeekdays } from '../lib/week-grid';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';

/** Sunday-first, matching the order of the `dayLabels` translation. */
const WEEKDAY_IDS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

interface MiniCalendarProps {
  selectedDate?: Date;
  onDateSelect?: (date: Date) => void;
}

export function MiniCalendar({ selectedDate: externalSelectedDate, onDateSelect }: Readonly<MiniCalendarProps>) {
  const t = useTranslations();
  // The translation lists the labels Sunday-first; show them from WEEK_STARTS_ON.
  const DAY_LABELS = t('sweep.miscA.miniCalendar.dayLabels').split(',');
  const dayHeaders = orderWeekdays(
    DAY_LABELS.map((label, dayIndex) => ({
      id: WEEKDAY_IDS[dayIndex] ?? `day-${dayIndex}`,
      label,
    })),
  );
  const today = new Date();
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [viewYear, setViewYear] = useState(today.getFullYear());
  // The calendar opens on today.
  const [selectedDate, setSelectedDate] = useState<Date>(externalSelectedDate ?? today);

  // Follows the main calendar: a date picked elsewhere, or its toolbar's arrows and Today.
  useEffect(() => {
    const handler = (e: Event) => {
      const date = new Date((e as CustomEvent).detail.date);
      setSelectedDate(date);
      setViewMonth(date.getMonth());
      setViewYear(date.getFullYear());
    };
    window.addEventListener('weldcalendar:navigate-to-date', handler);
    window.addEventListener('weldcalendar:view-date-changed', handler);
    return () => {
      window.removeEventListener('weldcalendar:navigate-to-date', handler);
      window.removeEventListener('weldcalendar:view-date-changed', handler);
    };
  }, []);

  const monthLabel = new Date(viewYear, viewMonth).toLocaleString(getIntlLocale(getLocale()), { month: 'long', year: 'numeric' });

  const goToPrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(viewYear - 1);
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(viewYear + 1);
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const handleDateClick = (date: Date) => {
    setSelectedDate(date);
    onDateSelect?.(date);
  };

  // Calendar grid: rows start on the calendar-wide week start (WEEK_STARTS_ON).
  const weeks = useMemo(() => buildMonthGrid(new Date(viewYear, viewMonth, 1)), [viewMonth, viewYear]);

  const isToday = (date: Date) =>
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();

  const isSelected = (date: Date) =>
    date.getDate() === selectedDate.getDate() &&
    date.getMonth() === selectedDate.getMonth() &&
    date.getFullYear() === selectedDate.getFullYear();

  const isCurrentMonth = (date: Date) => date.getMonth() === viewMonth;

  return (
    <div className="py-2.5">
      {/* Month navigation */}
      <div className="flex items-center justify-between mb-2.5 px-0.5">
        <span className="text-sm font-medium text-foreground ml-[9px]">{monthLabel}</span>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            onClick={goToPrevMonth}
            aria-label={t('bookingPortal.calendar.previousMonth')}
            className="p-1 rounded-md hover:bg-black/[0.05] dark:hover:bg-black/20 transition-colors"
          >
            <ChevronLeft className="h-4 w-4 text-muted-foreground" />
          </Button>
          <Button
            variant="ghost"
            onClick={goToNextMonth}
            aria-label={t('bookingPortal.calendar.nextMonth')}
            className="p-1 rounded-md hover:bg-black/[0.05] dark:hover:bg-black/20 transition-colors"
          >
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Button>
        </div>
      </div>

      {/* Day labels — matches the YearMonth header treatment exactly */}
      <div className="grid grid-cols-7">
        {dayHeaders.map(({ id, label }) => (
          <div key={id} className="text-[10px] text-muted-foreground text-center py-0.5">
            {label}
          </div>
        ))}
      </div>

      {/* One row per week. The selected day is a filled square, in a band over its whole week. */}
      <div>
        {weeks.map((week) => {
          const selectedWeek = week.some(isSelected);

          return (
            <div
              key={week[0]?.getTime()}
              className={cn('grid grid-cols-7 rounded-md', selectedWeek && 'bg-black/[0.05] dark:bg-white/[0.06]')}
            >
              {week.map((date) => {
                const current = isCurrentMonth(date);
                const todayDate = isToday(date);
                const selected = isSelected(date);

                return (
                  <Button
                    key={date.getTime()}
                    variant="ghost"
                    aria-pressed={selected}
                    aria-current={todayDate ? 'date' : undefined}
                    onClick={() => handleDateClick(date)}
                    className={cn(
                      // No padding and no hover fill of its own: the button's default 14px
                      // side padding squeezed the badge out of square, and only the badge
                      // shows the hover.
                      'relative text-[12px] font-medium h-8 w-full p-0 flex items-center justify-center transition-colors hover:bg-transparent dark:hover:bg-transparent',
                      current ? 'text-foreground' : 'text-muted-foreground/50',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block size-8 shrink-0 rounded-[4px] text-center leading-8 tabular-nums transition-colors',
                        todayDate && !selected && 'text-[#2563eb] font-semibold',
                        selected && 'bg-blue-400 text-zinc-950 font-semibold',
                        !selected && current && 'hover:bg-black/[0.05] dark:hover:bg-white/[0.06]',
                      )}
                    >
                      {date.getDate()}
                    </span>
                  </Button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
