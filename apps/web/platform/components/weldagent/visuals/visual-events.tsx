/**
 * Meetings and calendar events from a `show_events` spec, drawn as WeldMeet's
 * Upcoming list draws meetings (`app/weldmeet/upcoming/page.tsx`): grouped
 * into Live now, Today, Tomorrow, This week and on, each row the meeting's
 * type icon, its title (with a Live pill while it runs) and when it starts.
 * A wider chat adds who is invited. An online meeting that has not ended
 * offers Join where the list keeps its row menu; clicking a row asks about it.
 */

import { useState } from 'react';
import {
  addDays,
  addMonths,
  format,
  isBefore,
  isToday,
  isTomorrow,
  startOfDay,
  startOfMonth,
} from 'date-fns';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { CalendarDays } from 'lucide-react';
import type { EventItem, EventsVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { TranslationNamespaces } from '@weldsuite/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { ParticipantsCell } from '@/app/weldmeet/components/meeting-people-cells';
import { VideoCameraIcon } from '@/app/weldmeet/components/video-camera-icon';
import { getTranslations } from '@/lib/i18n';
import { appRowClass, isDateOnly, ListGroupHeader, parseMoment, RowOverlay } from './visual-rows';

export interface EventListLabels {
  allDay: string;
  join: string;
  joinMeeting: (name: string) => string;
  askAbout: (label: string) => string;
}

const HOUR_MS = 60 * 60 * 1000;

interface Placed {
  item: EventItem;
  start: Date | null;
  end: Date | null;
  allDay: boolean;
  live: boolean;
}

function place(item: EventItem, now: Date): Placed {
  const start = parseMoment(item.start);
  const allDay = item.allDay === true || isDateOnly(item.start);
  // Without an end a meeting runs an hour, as WeldMeet assumes; an all-day event the day.
  const hours = allDay ? 24 : 1;
  const end = parseMoment(item.end) ?? (start ? new Date(start.getTime() + hours * HOUR_MS) : null);
  const live = !allDay && start !== null && end !== null && start <= now && now < end;
  return { item, start, end, allDay, live };
}

type Weldmeet = TranslationNamespaces['weldmeet'];

/** The group WeldMeet's Upcoming list puts a meeting in, and the group's name. */
function groupOf(event: Placed, now: Date, t: Weldmeet): { order: number; label: string } {
  const { start } = event;
  if (event.live) return { order: 0, label: t.upcomingPage.groups.liveNow };
  if (!start) return { order: 9999, label: t.upcomingPage.groups.notScheduled };
  const endOfThisWeek = startOfDay(addDays(now, 7 - now.getDay()));
  const endOfNextWeek = addDays(endOfThisWeek, 7);
  const endOfThisMonth = startOfMonth(addMonths(now, 1));
  const endOfNextMonth = startOfMonth(addMonths(now, 2));
  if (isToday(start)) return { order: 1, label: t.upcomingPage.filters.today };
  if (isTomorrow(start)) return { order: 2, label: t.upcomingPage.filters.tomorrow };
  if (isBefore(start, endOfThisWeek)) return { order: 3, label: t.upcomingPage.filters.thisWeek };
  if (isBefore(start, endOfNextWeek)) return { order: 4, label: t.upcomingPage.filters.nextWeek };
  if (isBefore(start, endOfThisMonth)) return { order: 5, label: t.upcomingPage.filters.thisMonth };
  if (isBefore(start, endOfNextMonth)) return { order: 6, label: t.upcomingPage.groups.nextMonth };
  // After that a group per year ("2027"), as the list has for this year and next.
  return { order: 7 + Math.max(0, start.getFullYear() - now.getFullYear()), label: format(start, 'yyyy') };
}

/** When a meeting starts, as the Upcoming list writes it: "Today, 2:00 PM", "Dec 22, 9:30 AM". */
function whenLabel(event: Placed, t: Weldmeet, allDay: string): string {
  const { start } = event;
  if (!start) return '—';
  const time = event.allDay ? allDay : formatLocalized(start, 'p');
  if (isToday(start)) return t.upcomingPage.dateToday.replace('{time}', time);
  if (isTomorrow(start)) return t.upcomingPage.dateTomorrow.replace('{time}', time);
  return `${format(start, 'MMM d')}, ${time}`;
}

interface EventRowProps {
  event: Placed;
  labels: EventListLabels;
  t: Weldmeet;
  now: Date;
  columns: { people: boolean; join: boolean };
  onAsk?: (label: string, value?: string) => void;
}

function EventRow({ event, labels, t, now, columns, onAsk }: Readonly<EventRowProps>) {
  const { item } = event;
  const when = whenLabel(event, t, labels.allDay);
  const online = Boolean(item.joinUrl);
  const canJoin = online && (!event.end || event.end > now);
  const people = (item.attendees ?? []).map((name, i) => ({ key: `${name}:${i}`, name }));
  return (
    <div className={appRowClass(Boolean(onAsk), 'gap-6')}>
      {onAsk && <RowOverlay label={labels.askAbout(item.title)} onClick={() => onAsk(item.title, when)} />}
      {/* Meeting (+ live pill) */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {online ? (
          <VideoCameraIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        ) : (
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-500 dark:text-muted-foreground" />
        )}
        <span className="min-w-0 truncate text-sm font-medium text-gray-900 dark:text-foreground">{item.title}</span>
        {event.live && (
          <span className="flex shrink-0 items-center gap-1 rounded-[6px] bg-emerald-50 px-2 py-[4px] text-[12px] font-medium text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            {t.upcomingPage.live}
          </span>
        )}
      </div>
      {/* Date */}
      <div className="shrink-0 @[36rem]:w-[180px]">
        <span className="whitespace-nowrap text-sm tabular-nums">{when}</span>
      </div>
      {/* Participants */}
      {columns.people && (
        // Only the faces sit above the row's click target, so their names show on hover.
        <div className="hidden w-[140px] shrink-0 @[40rem]:block [&_[data-slot=tooltip-trigger]]:relative [&_[data-slot=tooltip-trigger]]:z-[1]">
          {people.length > 0 && (
            <ParticipantsCell
              people={people}
              countLabel={(count) => t.upcomingPage.participantCount.replace('{count}', String(count))}
            />
          )}
        </div>
      )}
      {/* Join, where the list has its row menu */}
      {columns.join && (
        <div className="flex w-[64px] shrink-0 justify-end">
          {canJoin && item.joinUrl && (
            <Button asChild variant="outline" size="sm" className="relative z-[1] h-7 px-2.5">
              <a href={item.joinUrl} target="_blank" rel="noopener noreferrer" aria-label={labels.joinMeeting(item.title)}>
                {labels.join}
              </a>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

interface VisualEventsProps {
  visual: EventsVisual;
  labels: EventListLabels;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualEvents({ visual, labels, onAsk }: Readonly<VisualEventsProps>) {
  const t = getTranslations('weldmeet');
  const [now] = useState(() => new Date());
  const placed = visual.items.map((item) => place(item, now));
  const groups = new Map<number, { label: string; events: Placed[] }>();
  for (const event of placed) {
    const { order, label } = groupOf(event, now, t);
    const group = groups.get(order) ?? { label, events: [] };
    group.events.push(event);
    groups.set(order, group);
  }
  const columns = {
    people: visual.items.some((item) => (item.attendees?.length ?? 0) > 0),
    join: placed.some((event) => event.item.joinUrl && (!event.end || event.end > now)),
  };

  return (
    // The last row's bottom border would double the card's; the card clips it.
    <div className="@container -mb-px">
      {[...groups.entries()]
        .sort(([a], [b]) => a - b)
        .map(([order, group]) => (
          <div key={order}>
            <ListGroupHeader label={group.label} count={group.events.length} />
            {group.events.map((event, i) => (
              <EventRow
                key={`${event.item.id ?? event.item.title}:${i}`}
                event={event}
                labels={labels}
                t={t}
                now={now}
                columns={columns}
                onAsk={onAsk}
              />
            ))}
          </div>
        ))}
    </div>
  );
}
