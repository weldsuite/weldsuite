import React, { useMemo } from 'react';
import { format, isToday } from 'date-fns';
import { cn } from '@/lib/utils';
import type { CalendarEvent } from '@/hooks/queries/use-calendar-queries';
import { getTranslations } from '@/lib/i18n';
import { isAllDayRowEvent, layoutAllDayRow } from '../lib/event-days';
import { MonthEventChip } from './month-event-chip';
import { useQuickCreatePreviewRange, useQuickCreatePreviewTitle } from './quick-create-preview-store';
import { TIME_LABEL_WIDTH, TODAY_BG_CLASS } from './calendar-shared';

/** Height of one lane (bar + breathing room), in px. */
const LANE_HEIGHT = 24;
/** Lanes shown before the row scrolls. */
const MAX_VISIBLE_LANES = 4;

interface AllDayRowProps {
  /** The visible days, left to right (1 for Day view, 4 for 4 Days, 7 for Week). */
  days: Date[];
  events: CalendarEvent[];
  getColor: (event: CalendarEvent) => string;
  /** Same handler the time-grid events use, so the detail panel opens. */
  onSelectEvent: (event: CalendarEvent, mouseEvent: React.MouseEvent) => void;
  allDayLabel: string;
  autoScheduledLabel: string;
  /** The slot of the open quick-create card; drawn here when it is all-day or 24h and longer. */
  previewStart?: Date;
  previewEnd?: Date;
  previewColor?: string;
}

const PREVIEW_ID = 'quick-create-preview';

/**
 * The strip between the day headers and the time grid that lists all-day and
 * multi-day events. A bar spans every visible day the event covers; bars that
 * continue past the visible window lose their rounded corner on that side.
 *
 * It sits outside the scrolling time grid and uses the same column template as
 * the day header, so its columns line up with the grid below.
 */
export function AllDayRow({
  days,
  events,
  getColor,
  onSelectEvent,
  allDayLabel,
  autoScheduledLabel,
  previewStart,
  previewEnd,
  previewColor = '#3b82f6',
}: Readonly<AllDayRowProps>) {
  const allDayPreview = useQuickCreatePreviewRange()?.allDay ?? false;
  const previewTitle = useQuickCreatePreviewTitle().trim();
  const { bars, laneCount } = useMemo(() => {
    const preview = previewStart && { id: PREVIEW_ID, startTime: previewStart, endTime: previewEnd, allDay: allDayPreview };
    return layoutAllDayRow<CalendarEvent | NonNullable<typeof preview>>(
      preview && isAllDayRowEvent(preview) ? [...events, preview] : events,
      days,
    );
  }, [events, days, previewStart, previewEnd, allDayPreview]);
  const lanes = Math.max(laneCount, 1);

  return (
    <div
      data-all-day-row
      className="grid shrink-0 border-b bg-background overflow-y-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
      style={{
        gridTemplateColumns: `var(--cal-time-label-width, ${TIME_LABEL_WIDTH}px) repeat(${days.length}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${lanes}, ${LANE_HEIGHT}px)`,
        maxHeight: MAX_VISIBLE_LANES * LANE_HEIGHT + 2,
      }}
    >
      <div
        className="border-r border-border flex items-start justify-end pr-3 pt-1 text-[11px] text-muted-foreground"
        style={{ gridColumn: 1, gridRow: `1 / span ${lanes}` }}
      >
        {allDayLabel}
      </div>

      {days.map((day, i) => (
        <div
          key={format(day, 'yyyy-MM-dd')}
          className={cn('border-r border-border last:border-r-0', isToday(day) && TODAY_BG_CLASS)}
          style={{ gridColumn: i + 2, gridRow: `1 / span ${lanes}` }}
        />
      ))}

      {bars.map((bar, i) => {
        const { event } = bar;
        const barClass = cn(bar.continuesBefore && 'rounded-l-none', bar.continuesAfter && 'rounded-r-none');
        return (
          <div
            key={event.id || i}
            className="min-w-0 px-0.5 py-0.5"
            style={{ gridColumn: `${bar.startCol + 2} / ${bar.endCol + 3}`, gridRow: bar.lane + 1 }}
          >
            {'title' in event ? (
              <MonthEventChip
                color={getColor(event)}
                time={null}
                title={event.title}
                status={event.status}
                autoScheduled={event.autoScheduled === true}
                autoScheduledLabel={autoScheduledLabel}
                className={cn('hover:brightness-95', barClass)}
                onClick={(e) => onSelectEvent(event, e)}
              />
            ) : (
              <MonthEventChip
                data-preview
                color={previewColor}
                title={previewTitle || getTranslations('weldcalendar').misc.noTitle}
                className={barClass}
                // As the preview on the time grid: only the fill is see-through.
                style={{ backgroundColor: `color-mix(in srgb, ${previewColor} 70%, var(--background))` }}
                // A press here must not count as a press outside the card, which closes it.
                onMouseDown={(e) => e.stopPropagation()}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
