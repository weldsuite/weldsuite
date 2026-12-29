import React, { useState, useCallback, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { useTaskDates } from '@/contexts/task-dates-context';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { createPortal } from 'react-dom';
import { useNavigate } from '@tanstack/react-router';
import { useSearchParams } from '@/lib/router';
import { getTranslations } from '@/lib/i18n';
import { parseEventLink } from '../lib/event-link';
import {
  format,
  startOfMonth,
  startOfWeek,
  addDays,
  addMinutes,
  addMonths,
  subMonths,
  addWeeks,
  subWeeks,
  isSameMonth,
  isSameDay,
  isToday,
} from 'date-fns';
import { defaultQuickCreateRange, defaultRangeForDay, normalizeQuickCreateRange, resolveQuickCreateTimes, resolveTaskSlot, shiftEndDate, shiftEndForStartTime } from './quick-create-dates';
import { useDismissOnOutsideMouseDown } from './quick-create-dismiss';
import { setQuickCreatePreviewRange, setQuickCreatePreviewTitle, useQuickCreatePreviewRange, useQuickCreatePreviewTitle } from './quick-create-preview-store';
import { inviteEmailFromQuery, inviteGuestId, readPendingGuest } from './guest-invite';
import { Mail, ChevronLeft, ChevronRight, Plus, CalendarDays, Clock, MapPin, Pencil, Trash2, X, EllipsisVertical, Users, AlignLeft, Flag, CircleDot, Tag, Repeat2, Search, Loader2, ListCollapse, Check, Pin, Sparkles, Copy, Settings } from 'lucide-react';
import { keepCardInView, placeCardNearAnchor } from '../lib/popover-position';
import { eventTextColor } from '../lib/event-text-color';
import { WEEK_STARTS_ON, formatClock, useTimeFormat, type TimeFormat } from '../lib/calendar-format';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageTabs } from '@weldsuite/ui/components/page-tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Calendar } from '@weldsuite/ui/components/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { Separator } from '@weldsuite/ui/components/separator';
import { Switch } from '@weldsuite/ui/components/switch';
import { Tabs, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { LocationAutocomplete } from './location-autocomplete';
import { MonthEventChip, MonthMoreButton, MONTH_CHIP_CLASS } from './month-event-chip';
import { monthCellCapacity, monthChipTime, splitMonthCellEvents, MONTH_DEFAULT_CAPACITY } from '../lib/month-layout';
import { AllDayRow } from './all-day-row';
import {
  countEventsByDay,
  dayKey as localDayKey,
  isAllDayRowEvent,
  timedEventsForDay,
  timedSegmentForDay,
  type TimedSegment,
} from '../lib/event-days';
import { formatBlockTimeRange, formatScheduleDateLabel, formatScheduleTime, getDateGroup } from '../lib/schedule';
import { bucketMonthEvents, dragDeltaDays, shiftEventByDays } from '../lib/month-events';
import { blockClockMinutes, layoutDayTimedEvents, timedBlockHorizontalStyle, timedBlockRange, MIN_BLOCK_PX, type TimedPlacement } from '../lib/timed-layout';
import { eventStatusKind, statusDotStyle, statusRowClass, statusSurfaceClass, statusSurfaceStyle, statusTitleClass } from '../lib/event-status';
import { buildMonthGrid, orderWeekdays } from '../lib/week-grid';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { cn } from '@/lib/utils';
import { isModuleOffered } from '@/lib/edition';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { MemberAvatar } from '@/components/member-avatar';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@weldsuite/ui/components/alert-dialog';
import {
  useCalendarEventsRange,
  useCreateCalendarEvent,
  useUpdateCalendarEvent,
  useDeleteCalendarEvent,
  useRescheduleCalendarEvent,
  useUnpinCalendarEvent,
  useUserCalendars,
  type CalendarEvent,
  type CalendarEventInput,
  type CalendarEventSaveResult,
  type UserCalendar,
} from '@/hooks/queries/use-calendar-queries';
import {
  EVENT_TYPE_COLORS,
  getEventPriorityLabels,
  getEventPriorityOptions,
  getEventStatusLabels,
  getEventStatusOptions,
  getEventTypeLabels,
  getEventTypeOptions,
  labelFor,
} from '../lib/event-form-schema';
import { applyEventFilters, matchesEventSearch, mergeSearchResults } from '../lib/event-filters';
import { buildEventFilterConfigs } from '../lib/event-filter-configs';
import { formatEventWhen } from '../lib/event-when';
import { getCurrentSlot, getNotifiableGuests, isSameSlot } from '../lib/event-reschedule';
import { isEditableTarget, isEscapeHandledElsewhere } from '../lib/escape-guard';
import { useSearchCalendarEvents } from '@/hooks/queries/use-calendar-queries';
import { useUser } from '@/lib/auth';
import { CalendarSearchResults } from './calendar-search-results';
import { RescheduleNotifyDialog } from './reschedule-notify-dialog';
import { EntityList, FilterPills, type HeaderColumn, type FilterConfig, type GroupConfig, type ActiveFilter } from '@/components/entity-list';
import { usePeople, type Person } from '@/components/objects/person/use-person-data';
import { QuickAddPersonDialog } from '@/app/weldcrm/people/components/quick-add-person-dialog';
import { RecordPickerCreateItem, RecordPickerItem, type RecordPickerOption } from '@/components/objects/_shared/record-picker-menu';
import { useCreateTask, type Task } from '@/hooks/use-crm-tasks';
import { useWorkspaceMembers, useWorkingHours, type WorkingHours, type DayHours } from '@/hooks/queries/use-settings-queries';
import { EventDialog } from './event-dialog';
import { GuestSearchInput } from './guest-search-input';
import { useObjectPanel, useObjectPanelNavigationSource } from '@/components/object-panel';
import { WeekDayHeader, TimeLabelColumn, TODAY_BLUE } from './calendar-shared';
import { getActiveCalendarIds } from './calendar-sidebar-section';
import { useSlotDrag } from '../hooks/use-slot-drag';
import {
  useAutoCreateWeldMeeting,
  WeldMeetCreateError,
  DEFAULT_WELDMEET_SETTINGS,
  type WeldMeetSettings,
} from '@/hooks/use-auto-create-weld-meeting';
import { EventNotificationDialog } from './event-notification-dialog';
import { useEventDrag } from '../hooks/use-event-drag';
import { useEventResize } from '../hooks/use-event-resize';
import { toast } from 'sonner';
import {
  getCalendarDateRange,
  getMobileMonthListRange,
  MOBILE_MONTHS_BACK,
  MOBILE_MONTHS_FORWARD,
  type CalendarView as View,
} from '../lib/date-range';
import { formatLocalized, getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@/lib/i18n/plural';


const HOURS = Array.from({ length: 24 }, (_, i) => i);

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

const DEFAULT_WORKING_HOURS: WorkingHours = {
  monday: { isOpen: true, openTime: '09:00', closeTime: '17:00' },
  tuesday: { isOpen: true, openTime: '09:00', closeTime: '17:00' },
  wednesday: { isOpen: true, openTime: '09:00', closeTime: '17:00' },
  thursday: { isOpen: true, openTime: '09:00', closeTime: '17:00' },
  friday: { isOpen: true, openTime: '09:00', closeTime: '17:00' },
  saturday: { isOpen: false },
  sunday: { isOpen: false },
};

function isWorkingHour(day: Date, hour: number, workingHours: WorkingHours | null | undefined): boolean {
  const hours = workingHours || DEFAULT_WORKING_HOURS;
  const dayName = DAY_KEYS[day.getDay()];
  const dayConfig = hours[dayName] as DayHours | undefined;
  if (!dayConfig?.isOpen || !dayConfig.openTime || !dayConfig.closeTime) return false;
  const [openH] = dayConfig.openTime.split(':').map(Number);
  const [closeH, closeM] = dayConfig.closeTime.split(':').map(Number);
  return hour >= openH && hour < (closeM > 0 ? closeH + 1 : closeH);
}

// Match object-panel / FloatingDrawer default width so the calendar event
// panel sits in the same ModuleContent row slot at the same size.
export const EVENT_PANEL_WIDTH = 400;

function getEventColor(event: CalendarEvent, calendarColorMap: Record<string, string>): string {
  const calColor = event.calendarId ? calendarColorMap[event.calendarId] : undefined;
  return event.color || calColor || EVENT_TYPE_COLORS[event.type] || '#6b7280';
}

interface QuickCreatePos {
  x: number;
  y: number;
  cardBottomY: number | null;
}

function queryCalendarBody(): HTMLElement | null {
  return document.querySelector('[data-calendar-body]') as HTMLElement | null;
}

/**
 * Left bound = the calendar grid's left edge, NOT viewport 0, so the popover
 * never slides over the sidebar.
 */
function getCalendarLeftBound(calBody: HTMLElement | null): number {
  return calBody ? calBody.getBoundingClientRect().left + 4 : 4;
}

function queryDayColumn(date: Date): HTMLElement | null {
  const dateKey = format(date, 'yyyy-MM-dd');
  return document.querySelector(`[data-day-col="${dateKey}"]`) as HTMLElement | null;
}

/**
 * Popover position next to a day column at the event's start hour. The card
 * bottom is reported so the popover can flip when it would overflow.
 */
function computeDayColumnPos(dayCol: HTMLElement, s: Date, e: Date, leftBound: number): QuickCreatePos {
  const colRect = dayCol.getBoundingClientRect();
  const firstHourCell = dayCol.querySelector('[data-calendar-cell]') as HTMLElement | null;
  const hourHeight = firstHourCell ? firstHourCell.offsetHeight : 48;
  const startHour = s.getHours() + s.getMinutes() / 60;
  const endHour = e.getHours() + e.getMinutes() / 60;
  const y = colRect.top + startHour * hourHeight;
  const cardBottomY = colRect.top + endHour * hourHeight;
  let x = colRect.left - 364;
  if (x < leftBound) x = colRect.right + 4;
  if (x + 370 > window.innerWidth) x = Math.max(leftBound, window.innerWidth - 370);
  return { x, y, cardBottomY };
}

/** Popover position next to a month-view cell, kept inside the viewport. */
function computeMonthCellPos(rect: DOMRect, anchorY: number, leftBound: number): QuickCreatePos {
  let x = rect.left - 364;
  let y = anchorY;
  if (x < leftBound) x = rect.right + 4;
  if (x + 370 > window.innerWidth) x = Math.max(leftBound, rect.left);
  if (y + 310 > window.innerHeight) y = Math.max(10, window.innerHeight - 320);
  return { x, y, cardBottomY: null };
}

/** Popover centred in the calendar area, or in the viewport without one. */
function computeCenteredPos(calBody: HTMLElement | null, yOffset: number): QuickCreatePos {
  const toolbarEl = calBody?.parentElement;
  if (toolbarEl) {
    const rect = toolbarEl.getBoundingClientRect();
    return {
      x: Math.round(rect.left + (rect.width - 360) / 2),
      y: Math.round(rect.top + (rect.height - 400) / 2) - yOffset,
      cardBottomY: null,
    };
  }
  return {
    x: Math.round((window.innerWidth - 360) / 2),
    y: Math.round((window.innerHeight - 400) / 2),
    cardBottomY: null,
  };
}

/**
 * Popover position relative to a given start/end time by reading the matching
 * [data-day-col]'s screen rect. Used after a preview-drag completes.
 */
function computeQuickCreatePosFromDate(s: Date, e: Date): QuickCreatePos {
  const dayCol = queryDayColumn(s);
  const leftBound = getCalendarLeftBound(queryCalendarBody());
  if (!dayCol) {
    return {
      x: Math.max(leftBound, Math.round((window.innerWidth - 360) / 2)),
      y: 100,
      cardBottomY: null,
    };
  }
  return computeDayColumnPos(dayCol, s, e, leftBound);
}

/** Popover position for a click / drag on the calendar grid; null keeps the current one. */
function computeQuickCreatePosForClick(
  currentView: View,
  mouseEvent: React.MouseEvent,
  s: Date,
  e: Date,
): QuickCreatePos | null {
  const cell = (mouseEvent.target as HTMLElement).closest('[data-calendar-cell]') as HTMLElement | null;
  const calBody = queryCalendarBody();

  // Day view: center on calendar area
  if (currentView === 'day') return computeCenteredPos(calBody, 60);
  if (!cell) return null;
  const leftBound = getCalendarLeftBound(calBody);
  const rect = cell.getBoundingClientRect();

  if (cell.dataset.date !== undefined) {
    // Month view: position next to the clicked cell. Align Y with the last
    // event button, where the preview will appear.
    const eventBtns = cell.querySelectorAll('button:not([data-cell-surface])');
    const lastBtn = eventBtns.length > 0 ? eventBtns[eventBtns.length - 1] : null;
    const anchorY = lastBtn ? lastBtn.getBoundingClientRect().bottom + 2 : rect.top + 28;
    return computeMonthCellPos(rect, anchorY, leftBound);
  }

  // Week/4Day views: prefer the day-column rect over the (sometimes-stale)
  // hover-cell rect so the popover anchors to the actual start column. Y is
  // derived from the start time, not mouseEvent.clientY (the drag-end
  // position, i.e. the bottom of the rendered card). The popover height is
  // measured in a layout effect — if it would overflow the viewport it gets
  // flipped so its bottom aligns with the card bottom (cardBottomY).
  const dayCol = queryDayColumn(s);
  if (dayCol) return computeDayColumnPos(dayCol, s, e, leftBound);

  // Default: popover sits to the LEFT of the column. If that pushes it past
  // the calendar's left edge, flip it to the RIGHT of the column instead.
  let x = rect.left - 364;
  if (x < leftBound) x = rect.right + 4;
  if (x + 370 > window.innerWidth) x = Math.max(leftBound, window.innerWidth - 370);
  return { x, y: mouseEvent.clientY, cardBottomY: null };
}

/** Width of the quick-create card and the height assumed until it is measured. */
const QUICK_CREATE_WIDTH = 360;
const QUICK_CREATE_ESTIMATED_HEIGHT = 420;

/**
 * Popover position when opened from the toolbar's New Event button: just below
 * the button, right-aligned to it and kept inside the viewport (the layout
 * effect in CalendarView re-clamps once the real height is known). Without the
 * button in the DOM it falls back to the slot's own day column / cell.
 */
function computeQuickCreatePosForToolbar(s: Date, e: Date): QuickCreatePos {
  const button = document.querySelector('[data-new-event-button]');
  if (button) {
    const rect = button.getBoundingClientRect();
    const { x, y } = placeCardNearAnchor({
      anchor: rect,
      card: { width: QUICK_CREATE_WIDTH, height: QUICK_CREATE_ESTIMATED_HEIGHT },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      order: ['below', 'above'],
      align: 'end',
    });
    return { x, y, cardBottomY: null };
  }
  const dateKey = format(s, 'yyyy-MM-dd');
  const dayCol = queryDayColumn(s);
  const monthCell = document.querySelector(`[data-date="${dateKey}"]`) as HTMLElement | null;
  const calBody = queryCalendarBody();
  const leftBound = getCalendarLeftBound(calBody);

  // Week / Day / 4Day views: next to the day column at the start hour.
  if (dayCol) return computeDayColumnPos(dayCol, s, e, leftBound);
  if (monthCell) {
    const rect = monthCell.getBoundingClientRect();
    return computeMonthCellPos(rect, rect.top + 28, leftBound);
  }
  return computeCenteredPos(calBody, 0);
}

/** Next full hour, used as the start of a new event without a chosen slot. */
function getNextFullHour(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

/** "Apr – May 2026" or "Dec 2026 – Jan 2027"; just "May 2026" when start and end share a month. */
function formatSpanLabel(start: Date, end: Date): string {
  if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
    return formatLocalized(start, 'MMMM yyyy');
  }
  const startLabel = formatLocalized(start, start.getFullYear() === end.getFullYear() ? 'MMM' : 'MMM yyyy');
  return `${startLabel} – ${formatLocalized(end, 'MMM yyyy')}`;
}

function getHeaderLabel(currentDate: Date, currentView: View): string {
  switch (currentView) {
    case 'month':
    case 'day':
      return formatLocalized(currentDate, 'MMMM yyyy');
    case 'week': {
      // When the visible week spans two months, show the boundary.
      const ws = startOfWeek(currentDate, { weekStartsOn: WEEK_STARTS_ON });
      return formatSpanLabel(ws, addDays(ws, 6));
    }
    case '4day':
      return formatSpanLabel(currentDate, addDays(currentDate, 3));
    case 'year':
      return format(currentDate, 'yyyy');
    case 'schedule':
      return formatSpanLabel(currentDate, addDays(currentDate, 60));
  }
}

/**
 * On mobile, fold week/4day/year onto the closest of the 3 mobile options so
 * the Select always shows a matching entry.
 */
function foldViewForMobile(currentView: View): View {
  if (currentView === 'week' || currentView === '4day' || currentView === 'day') return 'day';
  if (currentView === 'year') return 'month';
  return currentView;
}

export function CalendarView() {
  const t = getTranslations('weldcalendar');

  const VIEW_OPTIONS: { label: string; value: View }[] = [
    { label: t.calendarView.viewDay, value: 'day' },
    { label: t.calendarView.viewFourDay, value: '4day' },
    { label: t.calendarView.viewWeek, value: 'week' },
    { label: t.calendarView.viewMonth, value: 'month' },
    { label: t.calendarView.viewYear, value: 'year' },
    { label: t.calendarView.viewSchedule, value: 'schedule' },
  ];

  // Mobile: only Day / Month / List, matching Apple Calendar on iPhone.
  // Week and 4-day are hidden because their grid is unreadable on a phone
  // (mobile already redirects them to the day-timeline view); Year drills
  // into month-level navigation so it's redundant.
  const MOBILE_VIEW_OPTIONS: { label: string; value: View }[] = [
    { label: t.calendarView.viewDay, value: 'day' },
    { label: t.calendarView.viewMonth, value: 'month' },
    { label: t.calendarView.viewList, value: 'schedule' },
  ];

  const [currentDate, setCurrentDate] = useState(new Date());

  // Mobile detection — synchronous initial value so the first paint already
  // matches the viewport (no flash of the desktop layout on real phones).
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    const mql = window.matchMedia('(max-width: 767px)');
    const handler = () => setIsMobile(mql.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  const [currentView, setCurrentView] = useState<View>(() => {
    const saved = localStorage.getItem('weldcalendar:view');
    return (saved && ['month', 'week', '4day', 'day', 'year', 'schedule'].includes(saved)) ? saved as View : 'month';
  });
  const changeView = useCallback((view: View) => {
    setCurrentView(view);
    localStorage.setItem('weldcalendar:view', view);
  }, []);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Set when the edit dialog was opened from the event panel, so closing it returns there.
  const reopenPanelAfterDialogRef = useRef(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [defaultStart, setDefaultStart] = useState<Date | undefined>();
  const [defaultEnd, setDefaultEnd] = useState<Date | undefined>();
  const [visibilityKey, setVisibilityKey] = useState(0);

  // Pin-on-drop confirm dialog state
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<{
    event: CalendarEvent;
    newStart: Date;
    newEnd: Date;
  } | null>(null);

  const rescheduleEvent = useRescheduleCalendarEvent();
  const unpinEvent = useUnpinCalendarEvent();
  const { data: workingHoursData } = useWorkingHours();
  const navigate = useNavigate();
  const { open: openObjectPanel, closeAll: closeObjectPanels } = useObjectPanel();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const { data: calendarsData } = useUserCalendars();
  const allCalendars = useMemo(() => calendarsData?.data || [], [calendarsData]);

  const calendarFilterConfigs: FilterConfig[] = useMemo(() => buildEventFilterConfigs(allCalendars), [allCalendars]);

  // Listen for mini-calendar date navigation
  useEffect(() => {
    const handler = (e: Event) => {
      const date = new Date((e as CustomEvent).detail.date);
      // Keep the current view: Day shows that day, 4 Days starts at it, Week /
      // Month / Year contain it, Schedule lists from it.
      setCurrentDate(date);
    };
    window.addEventListener('weldcalendar:navigate-to-date', handler);
    return () => window.removeEventListener('weldcalendar:navigate-to-date', handler);
  }, []);

  // Sync mini calendar when main view date changes
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('weldcalendar:view-date-changed', { detail: { date: currentDate.toISOString() } }));
  }, [currentDate]);

  // Listen for sidebar visibility toggle
  useEffect(() => {
    const handler = () => setVisibilityKey((k) => k + 1);
    window.addEventListener('weldcalendar:visibility-changed', handler);
    return () => window.removeEventListener('weldcalendar:visibility-changed', handler);
  }, []);

  const activeCalendarIds = useMemo(
    () => getActiveCalendarIds(allCalendars),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allCalendars, visibilityKey],
  );
  const calendarIdsParam = activeCalendarIds.length > 0 ? activeCalendarIds.join(',') : undefined;
  const defaultCalendar = allCalendars.find((c) => c.isOwn && c.isDefault) || allCalendars.find((c) => c.isOwn);

  const dateRange = useMemo(() => getCalendarDateRange(currentDate, currentView), [currentDate, currentView]);
  const isTodayInView = useMemo(() => {
    const now = Date.now();
    return now >= new Date(dateRange.start).getTime() && now < new Date(dateRange.end).getTime();
  }, [dateRange]);
  // The mobile Month view is a scrolling list of months around today, so its
  // event dots need more than the one month grid `dateRange` covers.
  const fetchRange = useMemo(
    () => (isMobile && foldViewForMobile(currentView) === 'month' ? getMobileMonthListRange(new Date()) : dateRange),
    [isMobile, currentView, dateRange],
  );
  const { data: eventsData, isError: eventsFailed, refetch: refetchEvents } = useCalendarEventsRange(fetchRange.start, fetchRange.end, calendarIdsParam);
  const events = useMemo(() => eventsData?.data || [], [eventsData]);

  // Keep `selectedEvent` (the panel's data source) in sync with the refreshed
  // events list. Without this, inline edits in EventDetailPanel mutate the
  // server but the panel keeps rendering the stale snapshot taken at click
  // time — so the user sees no change and assumes the click didn't work.
  useEffect(() => {
    setSelectedEvent((prev) => {
      if (!prev?.id) return prev;
      const next = events.find((e) => e.id === prev.id);
      if (!next) return prev;
      // Cheap structural comparison — avoid re-setting state every render.
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
  }, [events]);

  const timeFormat = useTimeFormat();
  const { user } = useUser();
  const selfEmail = user?.primaryEmailAddress?.emailAddress;

  const filteredEvents = useMemo(() => applyEventFilters(events, activeFilters), [events, activeFilters]);

  // Search: the range query only holds the visible window, so a non-empty box
  // also asks the server (all dates) and the grid gives way to a results list.
  const trimmedSearch = searchQuery.trim();
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(trimmedSearch), 250);
    return () => clearTimeout(id);
  }, [trimmedSearch]);
  const { data: searchData, isFetching: isSearchFetching } = useSearchCalendarEvents(debouncedSearch, calendarIdsParam);
  const isSearching = trimmedSearch.length >= 2 && (debouncedSearch !== trimmedSearch || isSearchFetching);
  const searchResults = useMemo(() => {
    if (!trimmedSearch) return [];
    const local = filteredEvents.filter((evt) => matchesEventSearch(evt, trimmedSearch));
    const server = applyEventFilters(searchData?.data ?? [], activeFilters)
      .filter((evt) => matchesEventSearch(evt, trimmedSearch));
    return mergeSearchResults(server, local, Date.now());
  }, [trimmedSearch, filteredEvents, searchData, activeFilters]);

  // Previous / next in the task panel step through the task events shown, by start time.
  const panelTaskIds = useMemo(() => {
    const shown = trimmedSearch ? searchResults : filteredEvents;
    const taskEvents = shown
      .filter((evt) => evt.sourceType === 'task')
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
    return Array.from(new Set(taskEvents.flatMap((evt) => (evt.sourceId ? [evt.sourceId] : []))));
  }, [trimmedSearch, searchResults, filteredEvents]);
  useObjectPanelNavigationSource({ type: 'task', ids: panelTaskIds });

  const calendarColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const cal of allCalendars) {
      if (cal.color) map[cal.id] = cal.color;
    }
    return map;
  }, [allCalendars]);

  // Navigation
  const goToday = () => setCurrentDate(new Date());
  const goPrev = () => {
    if (currentView === 'schedule') setCurrentDate(addDays(currentDate, -30));
    else if (currentView === 'year') setCurrentDate(new Date(currentDate.getFullYear() - 1, currentDate.getMonth(), 1));
    else if (currentView === 'month') setCurrentDate(subMonths(currentDate, 1));
    else if (currentView === 'week') setCurrentDate(subWeeks(currentDate, 1));
    else if (currentView === '4day') setCurrentDate(addDays(currentDate, -4));
    else setCurrentDate(addDays(currentDate, -1));
  };
  const goNext = () => {
    if (currentView === 'schedule') setCurrentDate(addDays(currentDate, 30));
    else if (currentView === 'year') setCurrentDate(new Date(currentDate.getFullYear() + 1, currentDate.getMonth(), 1));
    else if (currentView === 'month') setCurrentDate(addMonths(currentDate, 1));
    else if (currentView === 'week') setCurrentDate(addWeeks(currentDate, 1));
    else if (currentView === '4day') setCurrentDate(addDays(currentDate, 4));
    else setCurrentDate(addDays(currentDate, 1));
  };

  // Quick-create inline card state
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [eventPreviewOpen, setEventPreviewOpen] = useState(false);
  // While the user is dragging the preview event card to reschedule it, the
  // popover hides (so it doesn't follow / occlude). The TimeSlotPreview itself
  // stays visible because it's gated on `quickCreateOpen` only.
  const [isPreviewDragging, setIsPreviewDragging] = useState(false);
  // `cardBottomY` is the screen-coord bottom of the dragged event card (when
  // launched from a time-grid drag). It's used to flip the popover so its
  // bottom aligns with the card bottom when the natural top alignment would
  // overflow the viewport. `null` means no card to flip against.
  const [quickCreatePos, setQuickCreatePos] = useState<QuickCreatePos>({ x: 0, y: 0, cardBottomY: null });
  const quickCreateRef = useRef<HTMLDivElement>(null);
  // Tracks whether the current mouse gesture (mousedown→mouseup) is the one
  // that closed an open popover. The same gesture's mouseup must NOT then
  // re-open the popover via onSelectSlot — the user has to click again.
  const dismissedByCurrentGestureRef = useRef(false);

  const [defaultEventType, setDefaultEventType] = useState<string>('event');
  const handleCreateEvent = useCallback((start?: Date, end?: Date, type?: string, mouseEvent?: React.MouseEvent, wasDrag?: boolean) => {
    // If the same gesture just dismissed an open popover (mousedown closed it,
    // and now mouseup is firing onSelectSlot), don't re-open — UNLESS the
    // gesture was a drag-to-create-range, in which case we want to switch the
    // popover to the new range immediately (Google Calendar-like).
    if (dismissedByCurrentGestureRef.current) {
      dismissedByCurrentGestureRef.current = false;
      if (!wasDrag) return;
    }
    setSelectedEvent(null);
    // Without a chosen slot: the next full hour when today is on screen, else
    // the day being viewed at 09:00 (a "New event" on another week must not
    // land on today).
    const viewedSlot = !start && !isTodayInView ? defaultRangeForDay(currentDate) : null;
    const s = start || viewedSlot?.start || getNextFullHour();
    const e = end || viewedSlot?.end || new Date(s.getTime() + 60 * 60 * 1000);
    setDefaultStart(s);
    setDefaultEnd(e);
    setDefaultEventType(type || 'event');
    setEventPreviewOpen(false);
    closeObjectPanels();

    const pos = mouseEvent
      ? computeQuickCreatePosForClick(currentView, mouseEvent, s, e)
      : computeQuickCreatePosForToolbar(s, e);
    if (pos) setQuickCreatePos(pos);
    setQuickCreateOpen(true);
  }, [currentView, closeObjectPanels, isTodayInView, currentDate]);

  // `?new=1` opens the same quick-create card as the toolbar's New event button.
  useCreateIntent(() => handleCreateEvent(undefined, undefined, 'event'), { ready: allCalendars.length > 0 });

  // Drag the unsaved preview card to reschedule. While dragging, the popover
  // hides; on release, defaultStart/defaultEnd are updated and the popover
  // reappears anchored to the new time.
  // The card's own fields win over the slot it was opened with, so a date or
  // time changed in the card moves the block too.
  const cardRange = useQuickCreatePreviewRange();
  const previewStart = cardRange?.start ?? defaultStart;
  const previewEnd = cardRange?.end ?? defaultEnd;
  const handlePreviewMouseDown = useCallback((e: React.MouseEvent) => {
    if (!previewStart || !previewEnd) return;
    e.preventDefault();
    e.stopPropagation();
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const origStart = previewStart;
    const origEnd = previewEnd;
    const durationMs = origEnd.getTime() - origStart.getTime();
    let dragging = false;
    let latestStart = origStart;
    let latestEnd = origEnd;

    // Capture the click offset within the card so the grab-point stays under
    // the cursor as it moves (matches the use-event-drag.ts pattern).
    const origDateKey = format(origStart, 'yyyy-MM-dd');
    const origCol = document.querySelector(`[data-day-col="${origDateKey}"]`) as HTMLElement | null;
    const origColRect = origCol?.getBoundingClientRect();
    const origFirstCell = origCol?.querySelector('[data-calendar-cell]') as HTMLElement | null;
    const origHourHeight = origFirstCell ? origFirstCell.offsetHeight : 48;
    const origStartTopPx = (origStart.getHours() + origStart.getMinutes() / 60) * origHourHeight;
    const grabOffsetPx = origColRect ? startMouseY - (origColRect.top + origStartTopPx) : 0;

    const onMove = (me: MouseEvent) => {
      const dx = me.clientX - startMouseX;
      const dy = me.clientY - startMouseY;
      if (!dragging) {
        if (Math.abs(dx) + Math.abs(dy) < 5) return;
        dragging = true;
        // The card (and the times typed in it) is gone while dragging.
        setDefaultStart(origStart);
        setDefaultEnd(origEnd);
        setIsPreviewDragging(true);
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }
      const el = document.elementFromPoint(me.clientX, me.clientY);
      const col = el?.closest('[data-day-col]') as HTMLElement | null;
      if (!col) return;
      const dayKey = col.dataset.dayCol;
      if (!dayKey) return;
      const colRect = col.getBoundingClientRect();
      const firstCell = col.querySelector('[data-calendar-cell]') as HTMLElement | null;
      const hh = firstCell ? firstCell.offsetHeight : 48;
      const newTopPx = me.clientY - colRect.top - grabOffsetPx;
      const clampedTop = Math.max(0, Math.min(newTopPx, 24 * hh - 12));
      const snappedTop = Math.round(clampedTop / (hh / 4)) * (hh / 4);
      const hours = Math.floor(snappedTop / hh);
      const minutes = Math.round(((snappedTop % hh) / hh) * 60 / 15) * 15;
      const newStart = new Date(dayKey + 'T00:00:00');
      newStart.setHours(hours, minutes, 0, 0);
      const newEnd = new Date(newStart.getTime() + durationMs);
      latestStart = newStart;
      latestEnd = newEnd;
      setDefaultStart(newStart);
      setDefaultEnd(newEnd);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (!dragging) return;
      // Wait one frame so the moved TimeSlotPreview is in the DOM before we
      // measure the new column rect for popover placement.
      requestAnimationFrame(() => {
        const pos = computeQuickCreatePosFromDate(latestStart, latestEnd);
        setQuickCreatePos(pos);
        setIsPreviewDragging(false);
      });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [previewStart, previewEnd]);

  // Resize the unsaved preview card from the top or bottom edge to adjust the
  // start or end time. Snaps to 15-minute increments. While resizing the
  // popover stays hidden; on release it reattaches to the new range.
  const handlePreviewResize = useCallback((edge: 'top' | 'bottom', e: React.MouseEvent) => {
    if (!previewStart || !previewEnd) return;
    e.preventDefault();
    e.stopPropagation();
    const origStart = previewStart;
    const origEnd = previewEnd;
    let resizing = false;
    let latestStart = origStart;
    let latestEnd = origEnd;

    const dateKey = format(origStart, 'yyyy-MM-dd');
    const col = document.querySelector(`[data-day-col="${dateKey}"]`) as HTMLElement | null;
    if (!col) return;
    const colRect = col.getBoundingClientRect();
    const firstCell = col.querySelector('[data-calendar-cell]') as HTMLElement | null;
    const hh = firstCell ? firstCell.offsetHeight : 48;

    const minDurationMs = 15 * 60 * 1000;
    const startMouseY = e.clientY;

    const onMove = (me: MouseEvent) => {
      if (!resizing) {
        if (Math.abs(me.clientY - startMouseY) < 3) return;
        resizing = true;
        setDefaultStart(origStart);
        setDefaultEnd(origEnd);
        setIsPreviewDragging(true);
        document.body.style.cursor = 'ns-resize';
        document.body.style.userSelect = 'none';
      }
      const localY = me.clientY - colRect.top;
      const clamped = Math.max(0, Math.min(localY, 24 * hh));
      const snapped = Math.round(clamped / (hh / 4)) * (hh / 4);
      const hours = Math.floor(snapped / hh);
      const minutes = Math.round(((snapped % hh) / hh) * 60 / 15) * 15;
      const next = new Date(dateKey + 'T00:00:00');
      next.setHours(hours, minutes, 0, 0);

      if (edge === 'top') {
        const cap = new Date(origEnd.getTime() - minDurationMs);
        const newStart = next.getTime() > cap.getTime() ? cap : next;
        latestStart = newStart;
        latestEnd = origEnd;
      } else {
        const floor = new Date(origStart.getTime() + minDurationMs);
        const newEnd = next.getTime() < floor.getTime() ? floor : next;
        latestStart = origStart;
        latestEnd = newEnd;
      }
      setDefaultStart(latestStart);
      setDefaultEnd(latestEnd);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (!resizing) return;
      requestAnimationFrame(() => {
        const pos = computeQuickCreatePosFromDate(latestStart, latestEnd);
        setQuickCreatePos(pos);
        setIsPreviewDragging(false);
      });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [previewStart, previewEnd]);

  // Close the popover on outside mousedown. The TimeSlotPreview inside the
  // calendar must remain interactive (so it can be dragged), so we use a
  // document-level listener instead of a backdrop overlay — the preview's
  // own mousedown handler stops propagation, so it won't trigger close.
  // When the dismissal happens, mark the gesture so the upcoming mouseup
  // (which may fire onSelectSlot for the same cell) doesn't re-open.
  // Popovers / selects / dialogs opened from the card (date picker, repeat)
  // render in a portal outside it; useDismissOnOutsideMouseDown treats them as
  // part of the card.
  const dismissQuickCreate = useCallback(() => {
    dismissedByCurrentGestureRef.current = true;
    setQuickCreateOpen(false);
  }, []);
  useDismissOnOutsideMouseDown(quickCreateOpen, quickCreateRef, dismissQuickCreate);

  // Clear the dismissal flag once the gesture ends — but only AFTER any
  // mouseup-driven onSelectSlot has had a chance to short-circuit. Using a
  // 0-delay setTimeout pushes the reset to the end of the current task,
  // which is after React has flushed the click → onSelectSlot path.
  useEffect(() => {
    const handleMouseUp = () => {
      if (!dismissedByCurrentGestureRef.current) return;
      setTimeout(() => { dismissedByCurrentGestureRef.current = false; }, 0);
    };
    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, []);

  // Keep the whole popover on screen, also when it grows (opening the date and
  // time fields makes it taller): see `keepCardInView`.
  useLayoutEffect(() => {
    if (!quickCreateOpen || isPreviewDragging) return;
    const el = quickCreateRef.current;
    if (!el) return;
    const place = () => {
      setQuickCreatePos((pos) => {
        const y = keepCardInView({ ...pos, height: el.offsetHeight, viewportHeight: window.innerHeight });
        return y === pos.y ? pos : { ...pos, y };
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [quickCreateOpen, isPreviewDragging, quickCreatePos.y, quickCreatePos.cardBottomY]);

  // Drag / resize of an event with guests: asked once ("send update?") before
  // anything is saved, instead of one "rescheduled" email per adjustment.
  const [guestDrop, setGuestDrop] = useState<{ event: CalendarEvent; newStart: Date; newEnd: Date } | null>(null);

  /** Saves a move and offers an Undo that restores the previous slot (re-notifying only if this move did). */
  const performReschedule = useCallback(async (
    event: CalendarEvent,
    newStart: Date,
    newEnd: Date,
    notifyAttendees: boolean,
  ) => {
    if (!event.id) return;
    const eventId = event.id;
    const previous = getCurrentSlot(event);
    try {
      await rescheduleEvent.mutateAsync({
        id: eventId,
        startTime: newStart.toISOString(),
        endTime: newEnd.toISOString(),
        notifyAttendees,
      });
    } catch {
      toast.error(t.toast.eventMoveFailed);
      return;
    }
    toast(t.toast.eventMoved, {
      action: {
        label: t.toast.undo,
        onClick: () => {
          rescheduleEvent
            .mutateAsync({ id: eventId, ...previous, notifyAttendees })
            .then(() => toast.success(t.toast.eventMoveUndone))
            .catch(() => toast.error(t.toast.eventMoveFailed));
        },
      },
    });
  }, [rescheduleEvent, t.toast.eventMoveFailed, t.toast.eventMoved, t.toast.eventMoveUndone, t.toast.undo]);

  const handleEventDrop = useCallback((event: CalendarEvent, newStart: Date, newEnd: Date) => {
    if (!event.id) return;
    if (isSameSlot(event, newStart, newEnd)) return;

    // For auto-scheduled task/activity events: show confirm dialog before pinning
    const isAutoScheduledEntity =
      (event.sourceType === 'task' || event.sourceType === 'activity') &&
      event.autoScheduled === true;

    if (isAutoScheduledEntity) {
      setPendingDrop({ event, newStart, newEnd });
      setPinDialogOpen(true);
      return;
    }

    if (getNotifiableGuests(event, selfEmail).length > 0) {
      setGuestDrop({ event, newStart, newEnd });
      return;
    }

    // No guests to tell: reschedule straight away (with an Undo toast).
    void performReschedule(event, newStart, newEnd, false);
  }, [performReschedule, selfEmail]);

  /** Answer of the "send update to guests?" dialog; `null` leaves the event where it was. */
  const resolveGuestDrop = useCallback((notifyAttendees: boolean | null) => {
    const drop = guestDrop;
    setGuestDrop(null);
    if (!drop || notifyAttendees === null) return;
    void performReschedule(drop.event, drop.newStart, drop.newEnd, notifyAttendees);
  }, [guestDrop, performReschedule]);

  /** Called when the user confirms "Pin to this time" in the dialog */
  const handleConfirmPin = useCallback(() => {
    if (!pendingDrop?.event.id) return;
    const { event, newStart, newEnd } = pendingDrop;
    rescheduleEvent.mutate(
      {
        id: event.id!,
        startTime: newStart.toISOString(),
        endTime: newEnd.toISOString(),
        manual: true,
      },
      {
        onSuccess: () => {
          const timeLabel = newStart.toLocaleTimeString(getIntlLocale(getLocale()), { hour: '2-digit', minute: '2-digit' });
          toast.success(t.toast.pinnedTo.replace('{time}', timeLabel), {
            action: {
              label: t.toast.undo,
              onClick: () => {
                if (event.id) unpinEvent.mutate(event.id);
              },
            },
          });
        },
      },
    );
    setPinDialogOpen(false);
    setPendingDrop(null);
  }, [pendingDrop, rescheduleEvent, unpinEvent, t.toast.pinnedTo, t.toast.undo]);

  /** Called when the user cancels the pin dialog — revert the optimistic position via query invalidation */
  const handleCancelPin = useCallback(() => {
    setPinDialogOpen(false);
    setPendingDrop(null);
  }, []);

  const handleSelectEvent = useCallback((event: CalendarEvent) => {
    // Task-backed events open the standard task object panel (same in-flow
    // right panel used in WeldFlow / WeldCRM) so behavior matches every other
    // surface where tasks appear. Edition flags (4.F3): that panel is WeldFlow's.
    if (event.sourceType === 'task' && event.sourceId && isModuleOffered('flow')) {
      setEventPreviewOpen(false);
      setQuickCreateOpen(false);
      setSelectedEvent(null);
      openObjectPanel({ type: 'task', id: event.sourceId });
      return;
    }

    // Native calendar events use the module-owned event panel (portaled into
    // ModuleContent's aside slot). Close any open object panel first so the
    // two never fight for the right-side row.
    closeObjectPanels();
    setSelectedEvent(event);
    setDefaultStart(undefined);
    setDefaultEnd(undefined);
    setQuickCreateOpen(false);
    setEventPreviewOpen(true);
  }, [openObjectPanel, closeObjectPanels]);

  const handleSelectSearchResult = useCallback((event: CalendarEvent) => {
    setCurrentDate(new Date(event.startTime));
    setSearchQuery('');
    setSearchOpen(false);
    handleSelectEvent(event);
  }, [handleSelectEvent]);

  // A link to one event (`?date=…&eventId=…`, as the top-bar calendar panel
  // writes it) shows that day and opens the event once its range has loaded.
  // The link is then taken off the URL, so closing the panel doesn't reopen it
  // and following the same link again does.
  const searchParams = useSearchParams();
  const linkedDateParam = searchParams.get('date');
  const linkedEventParam = searchParams.get('eventId');
  const pendingLinkedEventRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedDateParam && !linkedEventParam) return;
    const link = parseEventLink(linkedDateParam, linkedEventParam);
    if (link.date) setCurrentDate(link.date);
    pendingLinkedEventRef.current = link.eventId;
    void navigate({ to: '/weldcalendar', search: {}, replace: true });
  }, [linkedDateParam, linkedEventParam, navigate]);
  useEffect(() => {
    const eventId = pendingLinkedEventRef.current;
    if (!eventId) return;
    const event = events.find((e) => e.id === eventId);
    if (!event) return;
    pendingLinkedEventRef.current = null;
    handleSelectEvent(event);
  }, [events, handleSelectEvent]);

  // Escape key to close cards. A popover / dropdown / dialog that is open on
  // top of a card consumes its own Escape, and an inline editor in the panel
  // only cancels its edit: neither may also close the card underneath.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isEscapeHandledElsewhere(e)) return;
      if (quickCreateOpen) setQuickCreateOpen(false);
      if (eventPreviewOpen && !isEditableTarget(e.target)) setEventPreviewOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [quickCreateOpen, eventPreviewOpen]);

  // Listen for create-event from sidebar/header
  useEffect(() => {
    const handler = () => handleCreateEvent();
    window.addEventListener('weldcalendar:create-event', handler);
    return () => window.removeEventListener('weldcalendar:create-event', handler);
  }, [handleCreateEvent]);

  // Listen for navigate to new booking page
  useEffect(() => {
    const handler = () => navigate({ to: '/weldcalendar/scheduling/new' });
    window.addEventListener('weldcalendar:navigate-to-booking-new', handler);
    return () => window.removeEventListener('weldcalendar:navigate-to-booking-new', handler);
  }, [navigate]);

  const showDay = useCallback((day: Date) => {
    setCurrentDate(day);
    changeView('day');
  }, [changeView]);

  const handleSelectSlot = useCallback(
    (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => {
      handleCreateEvent(start, end, undefined, e as React.MouseEvent, wasDrag);
    },
    [handleCreateEvent],
  );

  // Header label
  const headerLabel = useMemo(() => getHeaderLabel(currentDate, currentView), [currentDate, currentView]);
  // The month written short, for a toolbar next to the open event panel.
  const shortHeaderLabel = headerLabel === formatLocalized(currentDate, 'MMMM yyyy') ? formatLocalized(currentDate, 'MMM yyyy') : headerLabel;

  // Color the inline quick-create preview renders with. Mirrors the priority
  // used by `getEventColor` on saved events so the preview matches the
  // eventual stored event's color and doesn't flicker on save.
  const selectedPreviewColor = quickCreateOpen
    ? (defaultCalendar?.color || EVENT_TYPE_COLORS[defaultEventType] || '#3b82f6')
    : undefined;

  return (
    <div className="flex-1 min-h-0 flex flex-col [--cal-time-label-width:60px] md:[--cal-time-label-width:72px]">
      {/* Toolbar */}
      <div className="@container flex items-center justify-between gap-2 border-b px-4 py-2.5 bg-background shrink-0 z-10">
        <div className="flex items-center gap-1 md:gap-2 min-w-0">
          <FilterPills
            filters={activeFilters}
            filterConfigs={calendarFilterConfigs}
            maxFilters={3}
            onFiltersChange={setActiveFilters}
            operatorLabels={{ is: t.calendarView.filterOperatorIs, 'is not': t.calendarView.filterOperatorIsNot }}
            labels={{ filter: t.calendarView.filterButton, selectCondition: t.calendarView.filterSelectCondition }}
          />
          <Button variant="ghost" size="icon" className="hidden md:inline-flex h-8 w-8 shrink-0" onClick={goPrev} aria-label={t.calendarView.previousPeriod}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="hidden md:inline-flex h-8 w-8 shrink-0" onClick={goNext} aria-label={t.calendarView.nextPeriod}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {/* One line and never clipped: in a narrow toolbar (the event panel open) the New event button drops its text instead. */}
          <h2 className="hidden md:block shrink-0 whitespace-nowrap text-[18px] @max-[480px]:text-base font-semibold ml-1 -translate-y-[1px]">
            {shortHeaderLabel === headerLabel ? headerLabel : (
              <>
                <span className="@max-[680px]:hidden">{headerLabel}</span>
                <span className="hidden @max-[680px]:inline">{shortHeaderLabel}</span>
              </>
            )}
          </h2>
        </div>

        <div className="flex items-center gap-1 md:gap-2 shrink-0">
          {!isTodayInView && (
            <Button variant="outline" size="sm" className="shadow-none shrink-0" onClick={goToday}>
              {t.calendarView.today}
            </Button>
          )}
          <CalendarSearchInput
            open={searchOpen}
            query={searchQuery}
            placeholder={t.calendarView.searchPlaceholder}
            toggleLabel={t.calendarView.searchToggle}
            onOpenChange={setSearchOpen}
            onQueryChange={setSearchQuery}
          />
          <Select
            value={isMobile ? foldViewForMobile(currentView) : currentView}
            onValueChange={(v) => changeView(v as View)}
          >
            <SelectTrigger size="sm" className="w-[110px] md:w-[130px] @max-[680px]:w-[104px] @max-[480px]:w-[88px] shadow-none" aria-label={t.calendarView.viewSelectLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(isMobile ? MOBILE_VIEW_OPTIONS : VIEW_OPTIONS).map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            data-new-event-button
            className="shadow-none max-md:h-8 max-md:px-2.5"
            onClick={() => handleCreateEvent(undefined, undefined, 'event')}
            aria-label={t.calendarView.newEvent}
            title={t.calendarView.newEvent}
          >
            <Plus className="h-3.5 w-3.5 mr-1 @max-[720px]:mr-0" />
            <span className="@max-[720px]:hidden">{t.calendarView.newEvent}</span>
          </Button>
        </div>
      </div>

      {/* Calendar Body */}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden" data-calendar-body>
        {trimmedSearch && (
          <CalendarSearchResults
            results={searchResults}
            isSearching={isSearching}
            calendarColorMap={calendarColorMap}
            timeFormat={timeFormat}
            onSelect={handleSelectSearchResult}
          />
        )}
        {!trimmedSearch && eventsFailed && !eventsData && (
          <div className="shrink-0 p-4">
            <ErrorState message={t.calendarView.eventsLoadFailed} onRetry={() => void refetchEvents()} />
          </div>
        )}
        {!trimmedSearch && (
        <CalendarBody
          currentView={currentView}
          isMobile={isMobile}
          onSelectDay={setCurrentDate}
          onShowDay={showDay}
          selectedEventId={eventPreviewOpen ? selectedEvent?.id : undefined}
          timeGrid={{
            currentDate,
            events: filteredEvents,
            calendarColorMap,
            onSelectEvent: handleSelectEvent,
            onSelectSlot: handleSelectSlot,
            selectedDate: quickCreateOpen ? previewStart : undefined,
            selectedEndDate: quickCreateOpen ? previewEnd : undefined,
            selectedType: quickCreateOpen ? defaultEventType : undefined,
            selectedColor: selectedPreviewColor,
            onEventDrop: handleEventDrop,
            workingHours: workingHoursData,
            onPreviewMouseDown: handlePreviewMouseDown,
            onPreviewResize: handlePreviewResize,
          }}
        />
        )}
      </div>

      {/* Inline quick-create card — rendered as fixed overlay so it's never clipped.
          We deliberately don't render a backdrop overlay so the TimeSlotPreview
          underneath stays interactive (drag-to-reschedule). Outside-click close
          is handled by a document-level mousedown listener above. The card
          itself is hidden during preview drag so it doesn't follow / occlude. */}
      {quickCreateOpen && !isPreviewDragging && (
        <div
            ref={quickCreateRef}
            className="fixed z-[70] w-[360px] bg-popover border rounded-xl shadow-lg animate-in fade-in-0 zoom-in-95"
            style={{ top: quickCreatePos.y, left: quickCreatePos.x }}
          >
            <QuickCreateCard
              defaultType={defaultEventType}
              defaultStart={defaultStart}
              defaultEnd={defaultEnd}
              calendars={allCalendars}
              defaultCalendarId={defaultCalendar?.id}
              onClose={() => setQuickCreateOpen(false)}
            />
          </div>
      )}

      {/* Event detail panel — slide-in matching TaskDetailPanel design */}
      <EventDetailPanel
        event={selectedEvent}
        isOpen={eventPreviewOpen}
        calendars={allCalendars}
        calendarColorMap={calendarColorMap}
        width={EVENT_PANEL_WIDTH}
        onClose={() => setEventPreviewOpen(false)}
        onEdit={() => {
          reopenPanelAfterDialogRef.current = true;
          setEventPreviewOpen(false);
          setDialogOpen(true);
        }}
      />

      <EventDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          // Cancelling (or saving) the edit goes back to the panel it was opened from.
          if (!open && reopenPanelAfterDialogRef.current) {
            reopenPanelAfterDialogRef.current = false;
            setEventPreviewOpen(true);
          }
        }}
        onDeleted={() => {
          reopenPanelAfterDialogRef.current = false;
          setSelectedEvent(null);
        }}
        event={selectedEvent}
        defaultStart={defaultStart}
        defaultEnd={defaultEnd}
        defaultType={defaultEventType}
        calendars={allCalendars}
        defaultCalendarId={defaultCalendar?.id}
      />

      <RescheduleNotifyDialog
        open={guestDrop !== null}
        onSend={() => resolveGuestDrop(true)}
        onDontSend={() => resolveGuestDrop(false)}
        onCancel={() => resolveGuestDrop(null)}
      />

      {/* Pin-on-drag confirmation dialog */}
      <AlertDialog open={pinDialogOpen} onOpenChange={(open) => { if (!open) handleCancelPin(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.pinDialog.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.pinDialog.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleCancelPin}>{t.pinDialog.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmPin}>{t.pinDialog.confirm}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}

/** Collapsed icon-only on mobile; expanding input on md+. */
function CalendarSearchInput({
  open,
  query,
  placeholder,
  toggleLabel,
  onOpenChange,
  onQueryChange,
}: Readonly<{
  open: boolean;
  query: string;
  placeholder: string;
  /** Accessible name of the collapsed icon button. */
  toggleLabel: string;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
}>) {
  return (
    <div className="relative flex items-center">
      <div className={cn(
        "flex items-center transition-all duration-200 ease-out",
        open ? "w-36 md:w-48" : "w-8"
      )}>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "h-8 w-8 p-0 flex-shrink-0 shadow-none transition-opacity duration-200",
            open && "opacity-0 pointer-events-none absolute"
          )}
          onClick={() => onOpenChange(true)}
          aria-label={toggleLabel}
          tabIndex={open ? -1 : 0}
        >
          <Search className="h-4 w-4" />
        </Button>
        <div className={cn(
          "relative transition-all duration-200 ease-out",
          open ? "opacity-100 w-36 md:w-48" : "opacity-0 w-0 pointer-events-none"
        )}>
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder={placeholder}
            aria-label={placeholder}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onBlur={() => !query && onOpenChange(false)}
            onKeyDown={(e) => { if (e.key === 'Escape') { onQueryChange(''); onOpenChange(false); } }}
            ref={(el) => { if (el && open) el.focus(); }}
            className="h-8 w-full pl-8 pr-3 text-sm border border-gray-200 dark:border-border rounded-md bg-white dark:bg-background focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}

/** Props shared by the week / 4-day / day / mobile timeline grids (month uses a subset). */
interface TimeGridViewProps {
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  selectedDate?: Date;
  selectedEndDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
  workingHours?: WorkingHours | null;
  onPreviewMouseDown?: (e: React.MouseEvent) => void;
  onPreviewResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
}

const DESKTOP_TIME_GRID_VIEWS = {
  week: WeekView,
  '4day': FourDayView,
  day: DayView,
} as const;

/** Picks the calendar view component for the current view + viewport. */
function CalendarBody({
  currentView,
  isMobile,
  onSelectDay,
  onShowDay,
  selectedEventId,
  timeGrid,
}: Readonly<{
  currentView: View;
  isMobile: boolean;
  onSelectDay: (day: Date) => void;
  onShowDay: (day: Date) => void;
  selectedEventId?: string;
  timeGrid: TimeGridViewProps;
}>) {
  if (currentView === 'year') {
    return <YearView currentDate={timeGrid.currentDate} events={timeGrid.events} onDateClick={onShowDay} />;
  }
  if (currentView === 'schedule') {
    return (
      <ScheduleView
        events={timeGrid.events}
        calendarColorMap={timeGrid.calendarColorMap}
        onSelectEvent={timeGrid.onSelectEvent}
      />
    );
  }
  if (currentView === 'month') {
    if (isMobile) {
      return (
        <MobileMonthView
          currentDate={timeGrid.currentDate}
          events={timeGrid.events}
          calendarColorMap={timeGrid.calendarColorMap}
          onSelectEvent={timeGrid.onSelectEvent}
          // Tapping a day opens that day's own view, where its events are listed.
          onSelectDay={onShowDay}
        />
      );
    }
    // Month view takes no working hours or preview drag / resize handlers.
    return (
      <MonthView
        currentDate={timeGrid.currentDate}
        events={timeGrid.events}
        calendarColorMap={timeGrid.calendarColorMap}
        onSelectEvent={timeGrid.onSelectEvent}
        onShowDay={onShowDay}
        selectedEventId={selectedEventId}
        onSelectSlot={timeGrid.onSelectSlot}
        selectedDate={timeGrid.selectedDate}
        selectedType={timeGrid.selectedType}
        selectedColor={timeGrid.selectedColor}
        onEventDrop={timeGrid.onEventDrop}
      />
    );
  }
  if (isMobile) return <MobileWeekTimelineView {...timeGrid} onSelectDay={onSelectDay} />;
  const DesktopView = DESKTOP_TIME_GRID_VIEWS[currentView];
  return <DesktopView {...timeGrid} />;
}

/** `userId` is set for workspace members (what a task assignment needs); `id` is the picker's own key. */
type GuestEntry = { id: string; name: string; email: string; userId?: string };

type MeetingSettings = WeldMeetSettings;

/** Initial form values: the event being edited wins over the caller's defaults. */
function getQuickCreateInitialValues(
  editEvent: CalendarEvent | null | undefined,
  defaults: { type: string; title?: string; location?: string; description?: string; calendarId?: string },
): {
  type: string;
  title: string;
  allDay: boolean;
  location: string;
  description: string;
  meetingUrl: string;
  calendarId: string | undefined;
} {
  return {
    type: editEvent?.type || defaults.type,
    title: editEvent?.title || defaults.title || '',
    allDay: editEvent?.allDay || false,
    location: editEvent?.location || defaults.location || '',
    description: editEvent?.description || defaults.description || '',
    meetingUrl: editEvent?.meetingUrl || '',
    calendarId: editEvent?.calendarId || defaults.calendarId,
  };
}

/**
 * Click target stretched over a row or cell whose content has other controls
 * (so the row itself cannot be a button). Controls inside the container need
 * `relative z-[1]` to stay clickable above it.
 */
function StretchedButton({
  label,
  onClick,
}: Readonly<{ label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }>) {
  return (
    <button
      type="button"
      data-cell-surface
      aria-label={label}
      onClick={onClick}
      className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    />
  );
}

/** Task labels row: inline input while active, otherwise the chips or a placeholder. */
function TaskLabelsRow({
  labels,
  isActive,
  onToggle,
  onClose,
  onAddLabel,
  onRemoveLabel,
}: Readonly<{
  labels: string[];
  isActive: boolean;
  onToggle: () => void;
  onClose: () => void;
  onAddLabel: (label: string) => void;
  onRemoveLabel: (label: string) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const summary =
    labels.length > 0 ? (
      <span className="flex items-center gap-1 flex-wrap">
        {labels.map((l) => (
          <span key={l} className="text-xs bg-accent px-2 py-0.5 rounded">{l}</span>
        ))}
      </span>
    ) : (
      <span className="text-sm text-foreground h-7 flex items-center">{t.quickCreate.labelsLabel}</span>
    );
  if (!isActive) {
    return (
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={onToggle}
      >
        <Tag className="h-4 w-4 text-muted-foreground shrink-0" />
        {summary}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-3 px-4 py-[10px] cursor-pointer">
      <Tag className="h-4 w-4 text-muted-foreground shrink-0" />
      <div className="flex-1">
        <Input
          placeholder={t.quickCreate.labelsPlaceholder}
          className="h-7 text-sm shadow-none border-0 px-0 focus-visible:ring-0 dark:bg-transparent"
          autoFocus
          onBlur={() => setTimeout(onClose, 150)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) {
              const val = (e.target as HTMLInputElement).value.trim();
              if (!labels.includes(val)) onAddLabel(val);
              (e.target as HTMLInputElement).value = '';
            }
          }}
        />
        {labels.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap mt-1.5">
            {labels.map((l) => (
              <span key={l} className="inline-flex items-center gap-1 text-xs bg-accent rounded px-2 py-0.5">
                {l}
                <Button variant="ghost" className="hover:text-foreground" onMouseDown={(e) => e.preventDefault()} onClick={() => onRemoveLabel(l)}>
                  <X className="h-2.5 w-2.5" />
                </Button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Guests / assignees row: the list with a search input while active, else a placeholder. */
function PeopleRow({
  people,
  isActive,
  emptyLabel,
  allowInvite = true,
  membersOnly = false,
  search,
  onSearchChange,
  onActivate,
  onDeactivate,
  onAdd,
  onRemove,
}: Readonly<{
  people: GuestEntry[];
  isActive: boolean;
  emptyLabel: string;
  /** Guests: a typed email address can be invited. Assignees: members / contacts only. */
  allowInvite?: boolean;
  /** Assignees: only workspace members can be picked (a task is assigned to a user). */
  membersOnly?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onActivate: () => void;
  onDeactivate: () => void;
  onAdd: (guest: GuestEntry) => void;
  onRemove: (id: string) => void;
}>) {
  const t = getTranslations('weldcalendar');
  if (people.length === 0 && !isActive) {
    return (
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={onActivate}
      >
        <Users className="h-4 w-4 text-muted-foreground shrink-0" />
        <span className="text-sm text-foreground h-7 flex items-center">{emptyLabel}</span>
      </button>
    );
  }
  return (
    <div className="relative px-4 py-[10px] cursor-pointer">
      {!isActive && <StretchedButton label={emptyLabel} onClick={onActivate} />}
      <div className="flex gap-3">
        <Users className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
        <div className="flex-1 min-w-0 space-y-1">
          {people.map((g) => (
            <div key={g.id} className="flex items-center justify-between gap-2 h-7">
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="h-[20px] w-[20px] rounded-[5.5px] bg-primary/10 flex items-center justify-center shrink-0 leading-none">
                  <span className="text-[10px] font-medium text-primary leading-none -mt-[0.5px]">
                    {(g.name?.[0] || g.email[0] || '?').toUpperCase()}
                  </span>
                </div>
                <span className="text-sm truncate leading-none">{g.name || g.email}</span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="relative z-[1] h-5 w-5 rounded-[5.5px] hover:bg-muted flex items-center justify-center shrink-0"
                aria-label={t.quickCreate.removeGuest.replace('{name}', g.name || g.email)}
                onClick={(e) => { e.stopPropagation(); onRemove(g.id); }}
              >
                <X className="h-3 w-3 text-muted-foreground" />
              </Button>
            </div>
          ))}
          {isActive && (
            <GuestSearchInput
              value={search}
              onChange={onSearchChange}
              selectedIds={people.map((g) => g.id)}
              selectedEmails={people.map((g) => g.email)}
              allowInvite={allowInvite}
              membersOnly={membersOnly}
              onSelect={onAdd}
              onBlurAway={onDeactivate}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Description row: auto-growing textarea while active, else the text or a placeholder. */
function DescriptionRow({
  isActive,
  description,
  descriptionRef,
  placeholder,
  emptyPlaceholder,
  onActivate,
  onDeactivate,
  onChange,
}: Readonly<{
  isActive: boolean;
  description: string;
  descriptionRef: React.RefObject<HTMLTextAreaElement | null>;
  placeholder: string;
  emptyPlaceholder: string;
  onActivate: () => void;
  onDeactivate: () => void;
  onChange: (value: string) => void;
}>) {
  // Focus the textarea when the row becomes active (replaces the autoFocus attribute).
  useEffect(() => {
    if (isActive) descriptionRef.current?.focus();
  }, [isActive, descriptionRef]);
  const summary = description ? (
    <span className="flex-1 min-w-0 text-sm text-foreground leading-7 truncate">{description}</span>
  ) : (
    <span className="flex-1 text-sm text-foreground leading-7">{emptyPlaceholder}</span>
  );
  if (!isActive) {
    return (
      <button
        type="button"
        className="flex w-full items-start gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={onActivate}
      >
        <AlignLeft className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
        {summary}
      </button>
    );
  }
  return (
    <div className="flex items-start gap-3 px-4 py-[10px] cursor-pointer">
      <AlignLeft className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
      <textarea
        ref={descriptionRef}
        placeholder={placeholder}
        value={description}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onDeactivate}
        rows={1}
        className="flex-1 text-sm leading-7 py-0 bg-transparent resize-none focus:outline-none overflow-hidden"
      />
    </div>
  );
}

/** Event date / time row: pickers while active, otherwise a one-line summary. */
function EventTimeRow({
  isActive,
  onToggle,
  allDay,
  onAllDayChange,
  startDate,
  endDate,
  startTime,
  endTime,
  onStartDateChange,
  onEndDateChange,
  onStartTimeChange,
  onEndTimeChange,
  onSubmit,
}: Readonly<{
  isActive: boolean;
  onToggle: () => void;
  allDay: boolean;
  onAllDayChange: (allDay: boolean) => void;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onStartTimeChange: (value: string) => void;
  onEndTimeChange: (value: string) => void;
  /** Enter in a time input saves the event. */
  onSubmit: () => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  // Opening or closing the row swaps the summary button for the editor (and
  // back), which remounts the toggle control. Keep keyboard focus on it.
  const rowRef = useRef<HTMLElement | null>(null);
  const refocusToggleRef = useRef(false);
  const toggle = () => {
    refocusToggleRef.current = !!rowRef.current?.contains(document.activeElement);
    onToggle();
  };
  useEffect(() => {
    if (!refocusToggleRef.current) return;
    refocusToggleRef.current = false;
    const row = rowRef.current;
    const target = row?.matches('button') ? row : row?.querySelector<HTMLElement>('[data-cell-surface]');
    target?.focus();
  }, [isActive]);
  const submitOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    onSubmit();
  };
  const summary = (
    <span className="flex flex-wrap items-center gap-x-1 text-sm min-h-7">
      <span>{formatLocalized(new Date(`${startDate}T00:00`), 'EEEE, MMM d')}</span>
      {!allDay && (
        <>
          <span className="text-muted-foreground">·</span>
          <span>{formatClock(new Date(`${startDate}T${startTime || '00:00'}`), timeFormat)}</span>
          <span className="text-muted-foreground">–</span>
          {/* An end on another day (one before the start rolls to the next day) says so. */}
          {endDate !== startDate && (
            <span>{formatLocalized(new Date(`${endDate}T00:00`), 'EEEE, MMM d')} ·</span>
          )}
          <span>{formatClock(new Date(`${endDate}T${endTime || '00:00'}`), timeFormat)}</span>
        </>
      )}
      {allDay && startDate !== endDate && (
        <>
          <span className="text-muted-foreground">–</span>
          <span>{formatLocalized(new Date(`${endDate}T00:00`), 'EEEE, MMM d')}</span>
        </>
      )}
      {allDay && startDate === endDate && (
        <span className="text-xs text-muted-foreground ml-1">· {t.calendarView.allDay}</span>
      )}
    </span>
  );
  if (!isActive) {
    return (
      <button
        ref={(el) => { rowRef.current = el; }}
        type="button"
        className="flex w-full items-start gap-3 px-4 py-[10px] text-left cursor-pointer transition-colors hover:bg-accent/50"
        onClick={toggle}
      >
        <Clock className="h-4 w-4 text-muted-foreground shrink-0 mt-[5px]" />
        <span className="block flex-1 min-w-0">{summary}</span>
      </button>
    );
  }
  return (
    <div ref={(el) => { rowRef.current = el; }} className="relative flex items-start gap-3 px-4 py-[10px] cursor-pointer transition-colors">
      <StretchedButton label={t.eventPreview.fieldWhen} onClick={toggle} />
      <Clock className="h-4 w-4 text-muted-foreground shrink-0 mt-[5px]" />
      <div className="flex-1 min-w-0 space-y-2">
        <div className="relative z-[1] space-y-2.5">
          <div className="flex items-center gap-2">
            <DatePickerField
              value={new Date(`${startDate}T00:00`)}
              onChange={(d) => onStartDateChange(format(d, 'yyyy-MM-dd'))}
            />
            <span className="text-muted-foreground text-xs shrink-0">–</span>
            <DatePickerField
              value={new Date(`${endDate}T00:00`)}
              onChange={(d) => onEndDateChange(format(d, 'yyyy-MM-dd'))}
            />
          </div>
          {!allDay && (
            <div className="flex items-center gap-2">
              <Input
                type="time"
                aria-label={t.eventDialog.startLabel}
                value={startTime}
                onKeyDown={submitOnEnter}
                onChange={(e) => onStartTimeChange(e.target.value)}
                className="h-[34px] text-sm shadow-none flex-1 [&::-webkit-calendar-picker-indicator]:hidden"
              />
              <span className="text-muted-foreground text-xs shrink-0">–</span>
              <Input
                type="time"
                aria-label={t.eventDialog.endLabel}
                value={endTime}
                onKeyDown={submitOnEnter}
                onChange={(e) => onEndTimeChange(e.target.value)}
                className="h-[34px] text-sm shadow-none flex-1 [&::-webkit-calendar-picker-indicator]:hidden"
              />
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{t.calendarView.allDay}</span>
            <Switch checked={allDay} onCheckedChange={onAllDayChange} aria-label={t.calendarView.allDay} className="h-[18.5px] [&_[data-slot=switch-thumb]]:translate-y-0" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * WeldMeet row: "add" button, the "link is created when you save" state, or the
 * link of an already-saved meeting. The meeting itself is only created when the
 * event is saved, so a pending row has a settings popover but no link to copy.
 */
function MeetingRow({
  meetingUrl,
  pending,
  linkCopied,
  settings,
  onAdd,
  onCopyLink,
  onUpdateSetting,
  onRemove,
}: Readonly<{
  meetingUrl: string;
  /** WeldMeet was added but the meeting is created on save. */
  pending: boolean;
  linkCopied: boolean;
  settings: MeetingSettings;
  onAdd: () => void;
  onCopyLink: () => void;
  onUpdateSetting: (patch: Partial<MeetingSettings>) => void;
  onRemove: () => void;
}>) {
  const t = getTranslations('weldcalendar');
  const hasMeeting = pending || !!meetingUrl;
  const icon = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      className="h-[18px] w-[18px] -mx-px text-muted-foreground shrink-0"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z"
      />
    </svg>
  );
  // The row is only a button while it still offers "add WeldMeet".
  if (!hasMeeting) {
    return (
      <button
        type="button"
        className="group flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={onAdd}
      >
        {icon}
        <span className="text-sm text-foreground h-7 flex items-center">
          {t.quickCreate.addWeldMeet}
        </span>
      </button>
    );
  }
  return (
    <div className="group flex items-center gap-3 px-4 py-[10px]">
      {icon}
      {hasMeeting && (
        <div className="flex items-center justify-between flex-1 h-7 min-w-0 gap-2">
          {meetingUrl ? (
            <span className="text-sm text-primary truncate">{meetingUrl}</span>
          ) : (
            <span className="text-sm text-muted-foreground truncate">{t.quickCreate.meetingLinkPending}</span>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            {/* Copy link: only once a real link exists */}
            {meetingUrl && (
              <Button
                variant="ghost"
                size="icon"
                type="button"
                title={t.quickCreate.copyMeetingLink}
                aria-label={t.quickCreate.copyMeetingLink}
                className="h-6 w-6 rounded-[5.5px] hover:bg-muted flex items-center justify-center"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyLink();
                }}
              >
                {linkCopied ? (
                  <Check className="h-3.5 w-3.5 text-green-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                )}
              </Button>
            )}

            {/* Meeting settings: applied when the meeting is created on save */}
            {pending && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    title={t.quickCreate.meetingSettings}
                    aria-label={t.quickCreate.meetingSettings}
                    className="h-6 w-6 rounded-[5.5px] hover:bg-muted flex items-center justify-center data-[state=open]:bg-muted"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="w-72 p-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <p className="text-sm font-medium mb-3">{t.quickCreate.meetingSettings}</p>
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">{t.quickCreate.meetingAccess}</label>
                      <Select
                        value={settings.accessType}
                        onValueChange={(v) =>
                          onUpdateSetting({ accessType: v as MeetingSettings['accessType'] })
                        }
                      >
                        <SelectTrigger className="h-8 text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="anyone_with_link">{t.quickCreate.meetingAccessAnyone}</SelectItem>
                          <SelectItem value="workspace">{t.quickCreate.meetingAccessWorkspace}</SelectItem>
                          <SelectItem value="invited_only">{t.quickCreate.meetingAccessInvited}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="weldmeet-waiting-room" className="text-sm">{t.quickCreate.meetingWaitingRoom}</label>
                      <Switch
                        id="weldmeet-waiting-room"
                        checked={settings.waitingRoom}
                        onCheckedChange={(c) => onUpdateSetting({ waitingRoom: c })}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="weldmeet-allow-recording" className="text-sm">{t.quickCreate.meetingAllowRecording}</label>
                      <Switch
                        id="weldmeet-allow-recording"
                        checked={settings.allowRecording}
                        onCheckedChange={(c) => onUpdateSetting({ allowRecording: c })}
                      />
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            )}

            {/* Remove meeting link */}
            <Button
              variant="ghost"
              size="icon"
              type="button"
              title={t.quickCreate.removeMeeting}
              aria-label={t.quickCreate.removeMeeting}
              className="h-6 w-6 rounded-[5.5px] hover:bg-muted flex items-center justify-center"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
            >
              <X className="h-3 w-3 text-muted-foreground" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Location row: autocomplete while active, else the value or a placeholder. */
function LocationRow({
  isActive,
  location,
  onActivate,
  onDeactivate,
  onChange,
}: Readonly<{
  isActive: boolean;
  location: string;
  onActivate: () => void;
  onDeactivate: () => void;
  onChange: (value: string) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const summary = location ? (
    <span className="text-sm text-foreground h-7 flex items-center truncate">{location}</span>
  ) : (
    <span className="text-sm text-foreground h-7 flex items-center">{t.quickCreate.addLocation}</span>
  );
  if (!isActive) {
    return (
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={onActivate}
      >
        <MapPin className="h-4 w-4 text-muted-foreground shrink-0" />
        {summary}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-3 px-4 py-[10px] cursor-pointer">
      <MapPin className="h-4 w-4 text-muted-foreground shrink-0" />
      <LocationAutocomplete
        placeholder={t.quickCreate.addLocation}
        value={location}
        onChange={onChange}
        className="h-7 text-sm shadow-none border-0 px-0 focus-visible:ring-0 dark:bg-transparent"
        autoFocus
        onBlurAfterGrace={onDeactivate}
      />
    </div>
  );
}

/** Repeat frequency picker for tasks (footer of the quick-create card). */
function RepeatPopover({
  repeat,
  onChange,
}: Readonly<{
  repeat: string | null;
  onChange: (repeat: string | null) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const options: { value: string | null; label: string }[] = [
    { value: null, label: t.quickCreate.noRepeat },
    { value: 'daily', label: t.quickCreate.repeatDaily },
    { value: 'weekly', label: t.quickCreate.repeatWeekly },
    { value: 'monthly', label: t.quickCreate.repeatMonthly },
    { value: 'yearly', label: t.quickCreate.repeatYearly },
  ];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size={repeat ? 'sm' : 'icon'}
          aria-label={t.quickCreate.repeatLabel}
          className={cn(
            'h-8',
            repeat
              ? 'gap-1.5 px-2.5 bg-primary/5 text-primary border-primary/10 hover:bg-primary/10 hover:text-primary'
              : 'w-8',
          )}
        >
          <Repeat2 className="h-4 w-4" />
          {repeat && <span className="text-xs">{repeat.charAt(0).toUpperCase() + repeat.slice(1)}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[140px] p-1 z-[80]" align="end" sideOffset={4}>
        {options.map((opt) => (
          <Button
            variant="ghost"
            key={opt.label}
            className={cn(
              'w-full text-left text-sm px-3 py-1.5 rounded-md transition-colors',
              repeat === opt.value ? 'bg-accent font-medium' : 'hover:bg-accent/50',
            )}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

// ============================================================================
// Quick Create Card (Google Calendar-style inline creation)
// ============================================================================

export function QuickCreateCard({
  defaultType,
  defaultStart,
  defaultEnd,
  defaultTitle,
  defaultDescription,
  defaultLocation,
  calendars,
  defaultCalendarId,
  onClose,
  showTypeTabs = true,
  editEvent,
  defaultGuests,
  defaultWeldMeet = false,
}: Readonly<{
  defaultType: string;
  defaultStart?: Date;
  defaultEnd?: Date;
  /** Pre-fill the title input when creating a new event. */
  defaultTitle?: string;
  /** Pre-fill the description field when creating a new event. */
  defaultDescription?: string;
  /** Pre-fill the location field when creating a new event. */
  defaultLocation?: string;
  calendars: UserCalendar[];
  defaultCalendarId?: string;
  onClose: () => void;
  showTypeTabs?: boolean;
  editEvent?: CalendarEvent | null;
  /** Pre-fill the guest list when creating a new event (e.g. "Schedule again"). */
  defaultGuests?: Array<{ email: string; name?: string }>;
  /** Start with "Add WeldMeet" switched on when creating a new event. */
  defaultWeldMeet?: boolean;
}>) {
  const t = getTranslations('weldcalendar');
  const [initial] = useState(() =>
    getQuickCreateInitialValues(editEvent, {
      type: defaultType,
      title: defaultTitle,
      location: defaultLocation,
      description: defaultDescription,
      calendarId: defaultCalendarId,
    }),
  );
  const [type, setType] = useState(initial.type);
  const [title, setTitle] = useState(initial.title);
  const [allDay, setAllDay] = useState(initial.allDay);
  const [initialRange] = useState(() => defaultQuickCreateRange(defaultStart, defaultEnd));
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [startTimeVal, setStartTimeVal] = useState(initialRange.startTime);
  const [endTimeVal, setEndTimeVal] = useState(initialRange.endTime);
  // Moving the start date moves the end date along, so the event keeps its length.
  const handleStartDateChange = (next: string) => {
    setEndDate((end) => shiftEndDate(startDate, next, end));
    setStartDate(next);
  };
  // Moving the start time moves the end time along too (00:00 - 01:00 -> 14:00
  // - 15:00), so changing it never turns the event into an overnight one.
  const handleStartTimeChange = (next: string) => {
    if (!allDay) {
      const shifted = shiftEndForStartTime(
        { startDate, startTime: startTimeVal, endDate, endTime: endTimeVal },
        next,
      );
      setEndDate(shifted.endDate);
      setEndTimeVal(shifted.endTime);
    }
    setStartTimeVal(next);
  };
  // What is saved: an end at or before the start (23:00 - 00:00 on one date)
  // rolls to the next day, so the card shows and sends the same end.
  const effectiveRange = normalizeQuickCreateRange(
    { startDate, startTime: startTimeVal, endDate, endTime: endTimeVal },
    allDay,
  );

  const [location, setLocation] = useState(initial.location);
  const [description, setDescription] = useState(initial.description);
  const [meetingUrl, setMeetingUrl] = useState(initial.meetingUrl);
  // "Add WeldMeet" only marks the event: the meeting (with the event's times,
  // guests and these settings) is created when the event is saved, so closing
  // the card without saving leaves no orphan meeting behind.
  // Edition flags (4.F3): WeldMeet links need the meet module.
  const meetOffered = isModuleOffered('meet');
  const [weldMeetPending, setWeldMeetPending] = useState(() => !editEvent && defaultWeldMeet && meetOffered);
  const [meetingLinkCopied, setMeetingLinkCopied] = useState(false);
  const [meetingSettings, setMeetingSettings] = useState<MeetingSettings>(DEFAULT_WELDMEET_SETTINGS);
  // Enter in the title input and the Save button can both fire a save.
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [guestSearch, setGuestSearch] = useState('');
  const [selectedGuests, setSelectedGuests] = useState<GuestEntry[]>(() => {
    if (editEvent?.attendees?.length) {
      return editEvent.attendees.map((a, i) => ({
        id: `attendee-${i}`,
        name: a.name || a.email,
        email: a.email,
      }));
    }
    if (!editEvent && defaultGuests?.length) {
      return defaultGuests.map((g, i) => ({
        id: `default-guest-${i}`,
        name: g.name || g.email,
        email: g.email,
      }));
    }
    return [];
  });
  const addGuests = (guests: GuestEntry[]) => {
    setSelectedGuests((prev) => [
      ...prev,
      ...guests.filter((guest) => !prev.some((g) => g.email.toLowerCase() === guest.email.toLowerCase())),
    ]);
    setGuestSearch('');
  };
  /** The address typed in the guest field but not picked from the list, as a guest. */
  const readTypedGuest = () => {
    const { email, unclear } = readPendingGuest(guestSearch, selectedGuests.map((g) => g.email));
    return { typed: email ? [{ id: inviteGuestId(email), name: email, email }] : [], unclear };
  };
  type RowField = 'guests' | 'meeting' | 'location' | 'description' | 'time' | 'assignee' | 'labels';
  const [activeField, setActiveField] = useState<RowField | null>(null);
  // Rows close a moment after they lose focus. By then another row may have
  // been opened, so a row only ever closes itself.
  const closeField = (field: RowField) => setActiveField((current) => (current === field ? null : current));

  // Auto-grow the description textarea from a single line instead of snapping
  // to a fixed 2-row height — keeps the row height (and the text position)
  // identical across the placeholder, editing, and preview states.
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = descriptionRef.current;
    if (el && activeField === 'description') {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [description, activeField]);

  // Task-specific state
  const [taskStatus, setTaskStatus] = useState<'todo' | 'in_progress' | 'done'>('todo');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | null>(null);
  const [taskDueDate, setTaskDueDate] = useState<Date | undefined>(() => defaultStart || undefined);
  const [taskDueTime, setTaskDueTime] = useState(() => {
    if (defaultStart) return format(defaultStart, 'HH:mm');
    return '';
  });
  const [taskLabels, setTaskLabels] = useState<string[]>([]);
  const [taskAssigneeSearch, setTaskAssigneeSearch] = useState('');
  const [taskAssignees, setTaskAssignees] = useState<GuestEntry[]>([]);
  const [taskRepeat, setTaskRepeat] = useState<string | null>(null);

  const createEvent = useCreateCalendarEvent();
  const updateEvent = useUpdateCalendarEvent();
  const createTask = useCreateTask();
  const taskDates = useTaskDates();
  const { saveEventWithWeldMeet } = useAutoCreateWeldMeeting();

  // Feed the typed title to the preview block this card leaves on the grid.
  const isEditing = !!editEvent;
  useEffect(() => {
    if (!isEditing) setQuickCreatePreviewTitle(title);
  }, [title, isEditing]);
  useEffect(() => () => setQuickCreatePreviewTitle(''), []);
  // And its date and times: a task by the slot it will be pinned to.
  useLayoutEffect(() => {
    if (isEditing) return;
    if (type === 'reminder') {
      const slot = resolveTaskSlot(taskDueDate, taskDueTime, { start: defaultStart, end: defaultEnd });
      setQuickCreatePreviewRange(
        slot && { start: slot.start, end: addMinutes(slot.start, slot.durationMinutes ?? 60), allDay: false },
      );
      return;
    }
    const { start, end } = resolveQuickCreateTimes({ startDate, startTime: startTimeVal, endDate, endTime: endTimeVal }, allDay);
    // A date that is being typed is not a date yet.
    const valid = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime());
    setQuickCreatePreviewRange(valid ? { start, end, allDay } : null);
  }, [isEditing, type, startDate, startTimeVal, endDate, endTimeVal, allDay, taskDueDate, taskDueTime, defaultStart, defaultEnd]);
  useEffect(() => () => setQuickCreatePreviewRange(null), []);

  const handleCopyMeetingLink = useCallback(async () => {
    if (!meetingUrl) return;
    try {
      await navigator.clipboard.writeText(meetingUrl);
      setMeetingLinkCopied(true);
      toast.success(t.quickCreate.meetingLinkCopied);
      window.setTimeout(() => setMeetingLinkCopied(false), 1500);
    } catch {
      // Clipboard blocked (e.g. insecure context) — surface a minimal hint.
      toast.error(t.quickCreate.meetingLinkCopied);
    }
  }, [meetingUrl, t.quickCreate.meetingLinkCopied]);

  // The meeting does not exist yet, so settings are only local state.
  const updateMeetingSetting = useCallback((patch: Partial<MeetingSettings>) => {
    setMeetingSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [pendingEventData, setPendingEventData] = useState<CalendarEventInput | null>(null);
  const [selectedCalendarId, setSelectedCalendarId] = useState(initial.calendarId);
  const isEditMode = !!editEvent?.id;
  const isTask = type === 'reminder';

  const defaultTitles: Record<string, string> = {
    event: t.quickCreate.defaultTitleEvent,
    reminder: t.quickCreate.defaultTitleTask,
    appointment: t.quickCreate.defaultTitleAppointment,
  };

  const taskStatusLabels = {
    todo: t.quickCreate.statusTodo,
    in_progress: t.quickCreate.statusInProgress,
    done: t.quickCreate.statusDone,
  };
  const taskPriorityLabels = {
    low: t.quickCreate.priorityLow,
    medium: t.quickCreate.priorityMedium,
    high: t.quickCreate.priorityHigh,
  };

  /**
   * Creates the task. The calendar block it gets is pinned to the day / slot the
   * card shows (the clicked one unless the due date was changed), so the
   * auto-scheduler does not move it elsewhere. Returns false when it failed (the
   * hook already reported it), so the card stays open.
   */
  const saveTask = async (finalTitle: string): Promise<boolean> => {
    const slot = resolveTaskSlot(taskDueDate, taskDueTime, { start: defaultStart, end: defaultEnd });
    const dueDate = taskDueDate
      ? slot && taskDueTime
        ? // A slot is a moment on this calendar, not a day: give it as the workspace's clock shows it.
          taskDates.fromMoment(slot.start)
        : new Date(taskDueDate.getFullYear(), taskDueDate.getMonth(), taskDueDate.getDate())
      : undefined;
    // Tasks are assigned to users: the members' user ids (flow-api keeps the
    // first as the primary assignee). The picker only offers members.
    const assigneeIds = taskAssignees.flatMap((a) => (a.userId ? [a.userId] : []));
    const result = await createTask.mutateAsync({
      title: finalTitle,
      description: description.trim() || undefined,
      status: taskStatus,
      priority: taskPriority || undefined,
      assigneeIds: assigneeIds.length > 0 ? assigneeIds : undefined,
      dueDate,
      startDate: slot?.start,
      duration: slot?.durationMinutes ?? undefined,
      labels: taskLabels.length > 0 ? taskLabels : undefined,
      repeat: taskRepeat ? { frequency: taskRepeat as NonNullable<Task['repeat']>['frequency'] } : undefined,
    });
    return result.success;
  };

  const getEventTimes = () =>
    resolveQuickCreateTimes({ startDate, startTime: startTimeVal, endDate, endTime: endTimeVal }, allDay);

  const buildEventData = (finalTitle: string, invited: GuestEntry[]): CalendarEventInput => {
    const { start, end } = getEventTimes();
    const url = meetingUrl.trim();
    const guests = invited.map((g) => ({ email: g.email, name: g.name && g.name !== g.email ? g.name : undefined }));
    return {
      calendarId: selectedCalendarId,
      title: finalTitle,
      type: type as CalendarEvent['type'],
      allDay,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      // The times above are the browser's local ones; the server stores this
      // zone with the event instead of guessing.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
      status: 'confirmed' as const,
      priority: 'normal' as const,
      location: location.trim() || undefined,
      description: description.trim() || undefined,
      isVirtual: weldMeetPending || !!url,
      // Editing: '' (not undefined) is what clears a link the user removed.
      meetingUrl: url || (isEditMode && editEvent?.meetingUrl ? '' : undefined),
      // Same for guests: [] clears them once the last one was removed.
      attendees: guests.length > 0 ? guests : isEditMode && editEvent?.attendees?.length ? [] : undefined,
    };
  };

  /**
   * Saves the event through `save`. With a pending WeldMeet the meeting is
   * created first (title, times, guests and settings of this form) and linked to
   * the event by the same request; see `saveEventWithWeldMeet`.
   */
  const persistEvent = async (
    eventData: CalendarEventInput,
    save: (data: CalendarEventInput) => Promise<CalendarEventSaveResult>,
  ): Promise<void> => {
    if (!weldMeetPending) {
      await save(eventData);
      return;
    }
    const { start, end } = getEventTimes();
    await saveEventWithWeldMeet({
      title: eventData.title ?? '',
      start,
      end,
      attendees: eventData.attendees?.map((a) => ({ email: a.email, name: a.name })),
      settings: meetingSettings,
      saveEvent: (url, weldMeetingId) => save({ ...eventData, meetingUrl: url, isVirtual: true, weldMeetingId }),
    });
  };

  /** A meeting that could not be created was already reported; anything else gets the generic toast. */
  const reportEventSaveError = (err: unknown) => {
    if (!(err instanceof WeldMeetCreateError)) toast.error(t.quickCreate.saveFailed);
  };

  /** Returns false when the event is not saved yet (waiting on the notification dialog, or it failed): don't close. */
  const saveEvent = async (finalTitle: string): Promise<boolean> => {
    const { typed, unclear } = readTypedGuest();
    if (unclear) {
      toast.error(t.eventDialog.invalidGuestEmail);
      setActiveField('guests');
      return false;
    }
    if (typed.length > 0) addGuests(typed);
    const eventData = buildEventData(finalTitle, [...selectedGuests, ...typed]);
    try {
      if (!isEditMode || !editEvent?.id) {
        await persistEvent(eventData, async (data) => (await createEvent.mutateAsync(data)).data);
        return true;
      }
      if (editEvent.attendees?.length) {
        // The meeting is created after the notify dialog is answered, not before.
        setPendingEventData(eventData);
        setShowUpdateDialog(true);
        return false;
      }
      const eventId = editEvent.id;
      await persistEvent(eventData, async (data) => (await updateEvent.mutateAsync({ id: eventId, data })).data);
      return true;
    } catch (err) {
      reportEventSaveError(err);
      return false;
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const finalTitle = title.trim() || defaultTitles[type] || t.calendarView.untitled;

      const saved = isTask ? await saveTask(finalTitle) : await saveEvent(finalTitle);
      if (!saved) return; // don't close yet — dialog pending or save failed
      onClose();
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleUpdateConfirm = async (sendNotification: boolean) => {
    if (!editEvent?.id || !pendingEventData || savingRef.current) return;
    const eventId = editEvent.id;
    savingRef.current = true;
    setIsSaving(true);
    try {
      await persistEvent(
        pendingEventData,
        async (data) => (await updateEvent.mutateAsync({ id: eventId, data, sendNotification })).data,
      );
      setPendingEventData(null);
      setShowUpdateDialog(false);
      onClose();
    } catch (err) {
      reportEventSaveError(err);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="overflow-y-auto max-h-[80vh]">
      {/* Title */}
      <div className="px-4 pt-4 pb-4">
        <Input
          placeholder={t.quickCreate.addTitlePlaceholder}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onClick={() => setActiveField(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.stopPropagation(); void handleSave(); }
          }}
          className="h-10 text-sm font-medium shadow-none"
          autoFocus
        />
      </div>

      {/* Type tabs. Edition flags (4.F3): tasks are WeldFlow's. */}
      {showTypeTabs && isModuleOffered('flow') && (
        <div className="px-4 pb-3">
          <Tabs value={type} onValueChange={(value) => { setType(value); setActiveField(null); }}>
            {/* `--muted` equals `--popover` in dark mode, so the default pill
                track is invisible inside this popover. Give the track a
                contrasting surface and the active pill a raised one in dark
                mode so it reads the same as light mode. */}
            <TabsList className="h-8 w-auto dark:bg-secondary">
              <TabsTrigger value="event" className="text-xs px-3 h-7 dark:data-[state=active]:bg-input">{t.quickCreate.typeEventTab}</TabsTrigger>
              <TabsTrigger value="reminder" className="text-xs px-3 h-7 dark:data-[state=active]:bg-input">{t.quickCreate.typeTaskTab}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      )}

      <Separator />

      {/* Rows */}
      <div className="divide-y">
        {isTask ? (
          <>
            {/* Task: Status row */}
            <InlineSelectRow
              icon={<CircleDot className="h-4 w-4 text-muted-foreground shrink-0" />}
              value={taskStatus}
              displayValue={taskStatusLabels[taskStatus]}
              options={[
                { value: 'todo', label: t.quickCreate.statusTodo },
                { value: 'in_progress', label: t.quickCreate.statusInProgress },
                { value: 'done', label: t.quickCreate.statusDone },
              ]}
              onChange={(v) => setTaskStatus(v as 'todo' | 'in_progress' | 'done')}
            />

            {/* Task: Priority row */}
            <InlineSelectRow
              icon={<Flag className="h-4 w-4 text-muted-foreground shrink-0" />}
              value={taskPriority || 'none'}
              displayValue={taskPriority ? taskPriorityLabels[taskPriority] : t.quickCreate.priorityLabel}
              options={[
                { value: 'none', label: t.quickCreate.priorityNone },
                { value: 'low', label: t.quickCreate.priorityLow },
                { value: 'medium', label: t.quickCreate.priorityMedium },
                { value: 'high', label: t.quickCreate.priorityHigh },
              ]}
              onChange={(v) => setTaskPriority(v === 'none' ? null : v as 'low' | 'medium' | 'high')}
            />

            {/* Task: Labels row */}
            <TaskLabelsRow
              labels={taskLabels}
              isActive={activeField === 'labels'}
              onToggle={() => setActiveField(activeField === 'labels' ? null : 'labels')}
              onClose={() => closeField('labels')}
              onAddLabel={(label) => setTaskLabels((prev) => [...prev, label])}
              onRemoveLabel={(label) => setTaskLabels((prev) => prev.filter((x) => x !== label))}
            />

            {/* Task: Assignees row */}
            <PeopleRow
              people={taskAssignees}
              isActive={activeField === 'assignee'}
              emptyLabel={t.quickCreate.assigneeLabel}
              allowInvite={false}
              membersOnly
              search={taskAssigneeSearch}
              onSearchChange={setTaskAssigneeSearch}
              onActivate={() => setActiveField('assignee')}
              onDeactivate={() => closeField('assignee')}
              onAdd={(guest) => {
                setTaskAssignees((prev) => [...prev, guest]);
                setTaskAssigneeSearch('');
              }}
              onRemove={(id) => setTaskAssignees((prev) => prev.filter((p) => p.id !== id))}
            />

            {/* Task: Due date & time row */}
            <InlineDateTimeRow
              icon={<CalendarDays className="h-4 w-4 text-muted-foreground shrink-0" />}
              date={taskDueDate}
              time={taskDueTime}
              onDateChange={setTaskDueDate}
              onTimeChange={setTaskDueTime}
              onSubmit={() => void handleSave()}
              placeholder={t.quickCreate.dueDatePlaceholder}
            />

            {/* Task: Description row */}
            <DescriptionRow
              isActive={activeField === 'description'}
              description={description}
              descriptionRef={descriptionRef}
              placeholder={t.quickCreate.descriptionPlaceholder}
              emptyPlaceholder={t.quickCreate.descriptionPlaceholder}
              onActivate={() => setActiveField('description')}
              onDeactivate={() => closeField('description')}
              onChange={setDescription}
            />
          </>
        ) : (
          <>
            {/* Event: Date/time row */}
            <EventTimeRow
              isActive={activeField === 'time'}
              onToggle={() => setActiveField(activeField === 'time' ? null : 'time')}
              allDay={allDay}
              onAllDayChange={setAllDay}
              startDate={effectiveRange.startDate}
              endDate={effectiveRange.endDate}
              startTime={startTimeVal}
              endTime={endTimeVal}
              onStartDateChange={handleStartDateChange}
              onEndDateChange={setEndDate}
              onStartTimeChange={handleStartTimeChange}
              onEndTimeChange={setEndTimeVal}
              onSubmit={() => void handleSave()}
            />

            {/* Event: Participants row */}
            <PeopleRow
              people={selectedGuests}
              isActive={activeField === 'guests'}
              emptyLabel={t.quickCreate.addParticipants}
              search={guestSearch}
              onSearchChange={setGuestSearch}
              onActivate={() => setActiveField('guests')}
              onDeactivate={() => {
                const { typed, unclear } = readTypedGuest();
                // Unfinished text stays in view, so nobody is left out unnoticed.
                if (unclear) return;
                if (typed.length > 0) addGuests(typed);
                closeField('guests');
              }}
              onAdd={(guest) => addGuests([guest])}
              onRemove={(id) => setSelectedGuests((prev) => prev.filter((p) => p.id !== id))}
            />

            {/* Event: WeldMeet row */}
            {meetOffered && (
              <MeetingRow
                meetingUrl={meetingUrl}
                pending={weldMeetPending}
                linkCopied={meetingLinkCopied}
                settings={meetingSettings}
                onAdd={() => setWeldMeetPending(true)}
                onCopyLink={handleCopyMeetingLink}
                onUpdateSetting={updateMeetingSetting}
                onRemove={() => {
                  setMeetingUrl('');
                  setWeldMeetPending(false);
                }}
              />
            )}

            {/* Event: Location row */}
            <LocationRow
              isActive={activeField === 'location'}
              location={location}
              onActivate={() => setActiveField('location')}
              onDeactivate={() => closeField('location')}
              onChange={setLocation}
            />

            {/* Event: Description row */}
            <DescriptionRow
              isActive={activeField === 'description'}
              description={description}
              descriptionRef={descriptionRef}
              placeholder={t.quickCreate.descriptionPlaceholder}
              emptyPlaceholder={t.quickCreate.descriptionWithDrivePlaceholder}
              onActivate={() => setActiveField('description')}
              onDeactivate={() => closeField('description')}
              onChange={setDescription}
            />

            {/* Event: Calendar row */}
            {calendars.length > 0 && (
              <CalendarSelectRow
                calendars={calendars}
                selectedId={selectedCalendarId}
                onChange={setSelectedCalendarId}
              />
            )}
          </>
        )}
      </div>

      <Separator />

      {/* Footer */}
      <div className="flex items-center justify-end px-4 py-3">
        <div className="flex items-center gap-1.5">
          {/* Repeat is only saved for tasks; events have no recurrence here. */}
          {isTask && <RepeatPopover repeat={taskRepeat} onChange={setTaskRepeat} />}
          <Button
            variant="default"
            size="sm"
            onClick={handleSave}
            disabled={createEvent.isPending || createTask.isPending || isSaving}
          >
            {t.quickCreate.save}
          </Button>
        </div>
      </div>

      <EventNotificationDialog
        open={showUpdateDialog}
        onOpenChange={(open) => { if (!open) { setShowUpdateDialog(false); setPendingEventData(null); } }}
        onConfirm={handleUpdateConfirm}
        isPending={updateEvent.isPending || isSaving}
        variant="update"
      />
    </div>
  );
}

// ============================================================================
// Month View
// ============================================================================

const NO_MONTH_ENTRIES: readonly { event: CalendarEvent }[] = [];

function MonthView({
  currentDate,
  events,
  calendarColorMap,
  onSelectEvent,
  onSelectSlot,
  selectedDate,
  selectedType,
  selectedColor,
  selectedEventId,
  onEventDrop,
  onShowDay,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  /** Opens the given day's own view; used by the "+N more" affordance. */
  onShowDay: (day: Date) => void;
  selectedDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  selectedEventId?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  // Shown live in the preview chip, like the time-grid preview block does.
  const typedTitle = useQuickCreatePreviewTitle().trim();
  const weeks = useMemo(() => buildMonthGrid(currentDate), [currentDate]);

  // Week rows are equal and fixed-height (they fill the available space and
  // never grow with their content), so how many chips fit in a day cell is
  // derived from the measured row height. Anything beyond that collapses into
  // a "+N more" line.
  const weeksRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  const weekCount = weeks.length;
  useLayoutEffect(() => {
    const el = weeksRef.current;
    if (!el) return;
    const measure = () => setRowHeight(el.clientHeight / weekCount);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [weekCount]);
  const chipCapacity = rowHeight === null ? MONTH_DEFAULT_CAPACITY : monthCellCapacity(rowHeight);

  // Group events by day. All-day and 24h+ events appear on every day they
  // cover (also on grid days that come after a start before the grid); other
  // events appear once, on their start day.
  const eventsByDay = useMemo(
    () => bucketMonthEvents(events, weeks[0][0], weeks.at(-1)![6]),
    [events, weeks],
  );

  // Drag-and-drop state
  const [dragEvent, setDragEvent] = useState<CalendarEvent | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const dragRef = useRef<{ event: CalendarEvent; originDate: string } | null>(null);
  const justDraggedRef = useRef(false);

  useEffect(() => {
    if (!dragEvent) return;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    const handleMouseMove = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const cell = el?.closest('[data-date]') as HTMLElement;
      if (cell?.dataset.date) {
        setDragOverDate(cell.dataset.date);
      }
    };
    const handleMouseUp = () => {
      if (dragRef.current && dragOverDate && dragOverDate !== dragRef.current.originDate) {
        // Move by the whole days between the chip's grabbed day and the drop
        // day, so a multi-day event grabbed on a continuation day shifts by
        // the distance dragged rather than snapping its start to the drop day.
        const evt = dragRef.current.event;
        const { start: newStart, end: newEnd } = shiftEventByDays(
          evt,
          dragDeltaDays(dragRef.current.originDate, dragOverDate),
        );
        onEventDrop(evt, newStart, newEnd);
      }
      justDraggedRef.current = true;
      setTimeout(() => { justDraggedRef.current = false; }, 50);
      dragRef.current = null;
      setDragEvent(null);
      setDragOverDate(null);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragEvent, dragOverDate, onEventDrop]);

  // `originDate` is the day cell the chip was grabbed in (a multi-day event has
  // a chip on each day it covers, so it is not always the start day).
  //
  // A press only becomes a drag once the mouse has moved 5px. The listeners go
  // on here, not in an effect: an effect runs on the next render, which for a
  // plain click is the one that opens the event, after the mouse was released.
  const stopWatchingPressRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopWatchingPressRef.current?.(), []);
  const handleEventDragStart = useCallback((evt: CalendarEvent, originDate: string, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    stopWatchingPressRef.current?.();
    const { clientX: startX, clientY: startY } = e;
    dragRef.current = { event: evt, originDate };
    const stop = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      stopWatchingPressRef.current = null;
    };
    const onMove = (move: MouseEvent) => {
      if (Math.abs(move.clientX - startX) + Math.abs(move.clientY - startY) <= 5) return;
      stop();
      setDragEvent(evt);
      setDragOverDate(originDate);
    };
    const onUp = () => {
      stop();
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    stopWatchingPressRef.current = stop;
  }, []);

  // Event chips (plus the "+N more" line) of one day cell. `reserved` is the
  // number of slots taken by the quick-create preview / drag ghost.
  const renderDayEventChips = (day: Date, dayEvents: readonly { event: CalendarEvent }[], reserved: number) => {
    const { visible, hidden } = splitMonthCellEvents(dayEvents.length, chipCapacity, reserved);
    const dayKeyStr = format(day, 'yyyy-MM-dd');
    return (
      <>
        {dayEvents.slice(0, visible).map(({ event: evt }, ei) => {
          const isEventSelected = selectedEventId === evt.id;
          const isDragging = dragEvent?.id === evt.id;
          return (
            <MonthEventChip
              key={evt.id || ei}
              color={getEventColor(evt, calendarColorMap)}
              time={monthChipTime(evt, timeFormat)}
              title={evt.title}
              status={evt.status}
              autoScheduled={evt.autoScheduled === true}
              autoScheduledLabel={t.viewExtras.autoScheduled}
              className={cn(
                isEventSelected && "ring-2 ring-inset ring-foreground/60",
                isDragging && "opacity-40 pointer-events-none",
              )}
              style={{ cursor: 'grab' }}
              onMouseDown={(e) => handleEventDragStart(evt, dayKeyStr, e)}
              onClick={(e) => {
                e.stopPropagation();
                if (!dragEvent && !justDraggedRef.current) onSelectEvent(evt, e);
              }}
            />
          );
        })}
        {hidden > 0 && (
          <MonthMoreButton
            label={t.misc.moreEvents.replace('{count}', String(hidden))}
            onClick={(e) => {
              e.stopPropagation();
              onShowDay(day);
            }}
          />
        )}
      </>
    );
  };

  const dayNames = orderWeekdays([
    t.bookingEditorDays.sun,
    t.bookingEditorDays.mon,
    t.bookingEditorDays.tue,
    t.bookingEditorDays.wed,
    t.bookingEditorDays.thu,
    t.bookingEditorDays.fri,
    t.bookingEditorDays.sat,
  ]);

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Day headers */}
      <div className="grid grid-cols-7 border-b">
        {dayNames.map((name) => (
          <div key={name} className="text-center text-xs font-medium text-muted-foreground py-2 border-r last:border-r-0">
            {name}
          </div>
        ))}
      </div>

      {/* Weeks */}
      {/* minmax(0, 1fr): a bare `1fr` has an implicit `auto` minimum, which lets
          a row grow to fit its chips and pushes the last week out of view. */}
      <div
        ref={weeksRef}
        className="grid flex-1 min-h-0 overflow-hidden"
        style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}
      >
        {weeks.map((week) => (
          <div key={format(week[0], 'yyyy-MM-dd')} className="grid grid-cols-7 grid-rows-1 min-h-0 border-b last:border-b-0 overflow-hidden">
            {week.map((day) => {
              const key = format(day, 'yyyy-MM-dd');
              const dayEvents = eventsByDay.get(key) ?? NO_MONTH_ENTRIES;
              const isCurrentMonth = isSameMonth(day, currentDate);
              const today = isToday(day);

              const isSelected = selectedDate && isSameDay(day, selectedDate);
              const previewColor = selectedColor || (selectedType ? (EVENT_TYPE_COLORS[selectedType] || '#3b82f6') : '#3b82f6');
              const isDragOver = dragEvent && dragOverDate === key && dragRef.current?.originDate !== key;

              return (
                <div
                  key={key}
                  data-calendar-cell
                  data-date={key}
                  className={cn(
                    'relative min-h-0 overflow-hidden border-r last:border-r-0 p-1 cursor-pointer transition-colors hover:bg-accent/30',
                    !isCurrentMonth && 'bg-muted/50',
                    today && 'bg-primary/[0.01]',
                    isSelected && 'bg-primary/5',
                    isDragOver && 'bg-primary/10 ring-2 ring-inset ring-primary/30',
                  )}
                >
                  <StretchedButton
                    label={formatLocalized(day, 'EEEE, MMM d')}
                    onClick={(e) => {
                      if (dragEvent) return;
                      const slot = defaultRangeForDay(day);
                      onSelectSlot(slot.start, slot.end, e);
                    }}
                  />
                  <div className="flex justify-end mb-0.5">
                    <span
                      className={cn(
                        'text-sm font-medium w-6 h-6 flex items-center justify-center rounded-[7px]',
                        today && 'text-[#3073f1] font-semibold',
                        !today && isCurrentMonth && 'text-foreground',
                        !today && !isCurrentMonth && 'text-muted-foreground',
                      )}
                    >
                      {format(day, 'd')}
                    </span>
                  </div>
                  {/* Chips and buttons sit above the cell's stretched create button. */}
                  <div className="space-y-0.5 overflow-hidden [&_button]:relative [&_button]:z-[1]">
                    {/* The quick-create preview / drag ghost occupies a slot too. */}
                    {renderDayEventChips(day, dayEvents, (isSelected && !dragEvent) || isDragOver ? 1 : 0)}
                    {/* Ghost preview on drag target */}
                    {isDragOver && dragEvent && (
                      <div
                        className="h-5 w-full flex items-center px-1.5 rounded-[6px] truncate text-left text-[11px] leading-4 font-medium opacity-60"
                        style={{
                          backgroundColor: getEventColor(dragEvent, calendarColorMap),
                          color: eventTextColor(getEventColor(dragEvent, calendarColorMap)),
                        }}
                      >
                        {dragEvent.title}
                      </div>
                    )}
                    {/* Preview block on selected date */}
                    {isSelected && !dragEvent && (
                      <Button
                        variant="ghost"
                        data-preview
                        className={cn(MONTH_CHIP_CLASS, 'animate-in fade-in-50')}
                        style={{ backgroundColor: previewColor, color: eventTextColor(previewColor) }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="min-w-0 truncate">{typedTitle || t.misc.noTitle}</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Mobile views — Apple Calendar-style. Phones can't show a 7-column week grid
// or per-cell event labels in a month grid, so on viewports under md (768px)
// we swap the desktop grids for these compact equivalents.
// ============================================================================

/** Inline colour for a mobile day number: filled blue when today is selected, blue text when only today. */
function mobileDayNumberStyle(selected: boolean, today: boolean): React.CSSProperties | undefined {
  if (selected && today) return { backgroundColor: TODAY_BLUE };
  if (today) return { color: TODAY_BLUE };
  return undefined;
}

/** A horizontal 7-day strip used as the header on mobile week / day views.
 *  Single-letter day initials, large date number, today in brand blue,
 *  selected day filled, a dot underneath if there are events that day. */
function MobileWeekDayStrip({
  weekDate,
  selectedDate,
  onSelectDay,
}: Readonly<{
  weekDate: Date;
  selectedDate: Date;
  events: CalendarEvent[];
  onSelectDay: (d: Date) => void;
}>) {
  const weekStart = startOfWeek(weekDate, { weekStartsOn: WEEK_STARTS_ON });
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  return (
    <div className="flex border-b shrink-0 px-1 py-2 bg-background">
      {days.map((day) => {
        const key = format(day, 'yyyy-MM-dd');
        const today = isToday(day);
        const selected = isSameDay(day, selectedDate);
        return (
          <Button
            variant="ghost"
            key={key}
            type="button"
            onClick={() => onSelectDay(day)}
            className="flex-1 min-w-0 flex flex-col items-center gap-1 px-0 py-1 focus:outline-none"
          >
            <span
              className={cn(
                'text-[11px] font-medium uppercase tracking-wide',
                today ? 'font-semibold' : 'text-muted-foreground',
              )}
              style={today ? { color: TODAY_BLUE } : undefined}
            >
              {formatLocalized(day, 'EEEEE')}
            </span>
            <span
              className={cn(
                'h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-[15px] font-medium transition-colors',
                selected && today && 'text-white',
                selected && !today && 'bg-foreground text-background',
                !selected && today && 'font-semibold',
                !selected && !today && 'text-foreground',
              )}
              style={mobileDayNumberStyle(selected, today)}
            >
              <span className="translate-y-px">{format(day, 'd')}</span>
            </span>
          </Button>
        );
      })}
    </div>
  );
}

/** Mobile week / day view — week-strip header + a single-day timeline. The
 *  user picks a day in the strip to swap the timeline; toolbar PREV/NEXT
 *  navigate by week (handled by the parent's existing goPrev / goNext when
 *  currentView is 'week'). */
function MobileWeekTimelineView(props: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectDay: (d: Date) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  selectedDate?: Date;
  selectedEndDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
  workingHours?: WorkingHours | null;
  onPreviewMouseDown?: (e: React.MouseEvent) => void;
  onPreviewResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
}>) {
  const { currentDate, events, onSelectDay, ...dayProps } = props;

  // Horizontal swipe → previous / next day with a smooth slide.
  //
  // PERF: during the drag and snap animation we mutate `stripRef.current.style`
  // directly instead of going through React state. setState on every touchmove
  // would force a re-render of three heavyweight DayViews ~60×/sec — that's
  // the lag. The transform never depends on React state until `onSelectDay`
  // commits, at which point the layout effect below resets the strip in one
  // synchronous step (no animated jump back to centre).
  const containerRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; width: number } | null>(null);
  const dragLockedRef = useRef<'horizontal' | 'vertical' | null>(null);
  const snapDirRef = useRef<-1 | 0 | 1>(0);

  const dayPrev = useMemo(() => addDays(currentDate, -1), [currentDate]);
  const dayNext = useMemo(() => addDays(currentDate, 1), [currentDate]);

  const SLIDE_TRANSITION = 'transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1)';

  const setStripTransform = (px: number, withTransition: boolean) => {
    const el = stripRef.current;
    if (!el) return;
    el.style.transition = withTransition ? SLIDE_TRANSITION : 'none';
    el.style.transform = `translate3d(calc(-33.3333% + ${px}px), 0, 0)`;
  };

  // Whenever currentDate changes (slide commit OR user tap on the week strip),
  // snap the inner strip back to centre with no animation. The new currentDate
  // re-renders the three slots; the centre slot now shows the day the user
  // landed on, so the reset is invisible.
  useLayoutEffect(() => {
    setStripTransform(0, false);
    // Re-enable transitions for the next interaction once the snap is committed.
    const id = requestAnimationFrame(() => {
      const el = stripRef.current;
      if (el) el.style.transition = SLIDE_TRANSITION;
    });
    return () => cancelAnimationFrame(id);
  }, [currentDate]);

  // Touch handlers — attached via useEffect (not React's synthetic events) so
  // we can register touchmove as { passive: false } and use preventDefault to
  // suppress native horizontal pan during a swipe.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || snapDirRef.current !== 0) return;
      const t = e.touches[0];
      touchStartRef.current = {
        x: t.clientX,
        y: t.clientY,
        width: container.clientWidth,
      };
      dragLockedRef.current = null;
    };

    const onMove = (e: TouchEvent) => {
      const start = touchStartRef.current;
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;

      if (dragLockedRef.current === null) {
        if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
          dragLockedRef.current =
            Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'vertical';
        } else {
          return;
        }
      }

      if (dragLockedRef.current === 'horizontal') {
        if (e.cancelable) e.preventDefault();
        // Direct DOM update — no React render, no DayView reconciliation.
        setStripTransform(dx, false);
      }
    };

    const onEnd = (e: TouchEvent) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const wasHorizontal = dragLockedRef.current === 'horizontal';
      dragLockedRef.current = null;
      if (!start || !wasHorizontal) return;

      const dx = e.changedTouches[0].clientX - start.x;
      const threshold = Math.min(60, start.width * 0.2);
      if (Math.abs(dx) >= threshold) {
        const dir: -1 | 1 = dx < 0 ? 1 : -1;
        snapDirRef.current = dir;
        // Animate the rest of the way to the slide end.
        setStripTransform(dir * -start.width, true);
      } else {
        // Spring back to centre with a transition.
        setStripTransform(0, true);
      }
    };

    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: true });
    container.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  // Slide-to-commit handler — attached to the strip's transitionend. Fires
  // for both the snap-back (springs to 0, ignored) and the slide-to-next
  // (commits the day). The layout effect above handles the centre reset.
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const handler = (e: TransitionEvent) => {
      if (e.target !== el || e.propertyName !== 'transform') return;
      if (snapDirRef.current === 0) return;
      const dir = snapDirRef.current;
      snapDirRef.current = 0;
      onSelectDay(addDays(currentDate, dir));
    };
    el.addEventListener('transitionend', handler);
    return () => el.removeEventListener('transitionend', handler);
  }, [currentDate, onSelectDay]);

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden [touch-action:pan-y] [overscroll-behavior-x:contain]">
      <MobileWeekDayStrip
        weekDate={currentDate}
        selectedDate={currentDate}
        events={events}
        onSelectDay={onSelectDay}
      />
      <div
        ref={containerRef}
        className="flex-1 min-h-0 relative overflow-hidden [touch-action:pan-y] [overscroll-behavior-x:contain]"
      >
        <div
          ref={stripRef}
          className="absolute inset-0 flex will-change-transform"
          style={{
            width: '300%',
            transform: 'translate3d(calc(-33.3333% + 0px), 0, 0)',
            transition: SLIDE_TRANSITION,
          }}
        >
          <div className="w-1/3 h-full overflow-hidden">
            <DayView currentDate={dayPrev} events={events} hideHeader {...dayProps} />
          </div>
          <div className="w-1/3 h-full overflow-hidden">
            <DayView currentDate={currentDate} events={events} hideHeader {...dayProps} />
          </div>
          <div className="w-1/3 h-full overflow-hidden">
            <DayView currentDate={dayNext} events={events} hideHeader {...dayProps} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Apple-style mobile month — compact grid with event dots (no labels), and
 *  the selected day's events listed in a scrollable section below the grid. */
/** One month's grid inside the continuous-scroll mobile month view. Renders
 *  only the days of `month` — outside-month cells are blank so months read as
 *  separate blocks (matching iPhone Calendar). */
function MobileMonthBlock({
  month,
  currentDate,
  eventCounts,
  onSelectDay,
}: Readonly<{
  month: Date;
  currentDate: Date;
  /** Events per `yyyy-MM-dd`; a day with at least one gets a dot. */
  eventCounts: ReadonlyMap<string, number>;
  onSelectDay: (d: Date) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const weeks = useMemo(() => buildMonthGrid(month), [month]);
  const monthKey = format(month, 'yyyy-MM');

  return (
    <div data-month-key={monthKey} className="pb-2">
      <div className="px-4 pt-5 pb-2 text-[17px] font-semibold">
        {formatLocalized(month, 'MMMM')}
        {month.getMonth() === 0 || isSameMonth(month, new Date()) ? (
          <span className="text-muted-foreground font-normal"> {format(month, 'yyyy')}</span>
        ) : null}
      </div>
      <div className="grid">
        {weeks.map((week) => (
          <div key={format(week[0], 'yyyy-MM-dd')} className="grid grid-cols-7">
            {week.map((day) => {
              const inMonth = isSameMonth(day, month);
              if (!inMonth) {
                // Empty slot for prev/next-month padding — keeps the dates of
                // each month aligned to their true weekday column.
                return <div key={format(day, 'yyyy-MM-dd')} className="h-12" />;
              }
              const today = isToday(day);
              const selected = isSameDay(day, currentDate);
              const count = eventCounts.get(localDayKey(day)) ?? 0;
              return (
                <Button
                  variant="ghost"
                  key={format(day, 'yyyy-MM-dd')}
                  type="button"
                  onClick={() => onSelectDay(day)}
                  aria-label={count > 0
                    ? `${formatLocalized(day, 'EEEE, MMMM d')}, ${plural(count, t.viewExtras.eventCountForms, getLocale())}`
                    : undefined}
                  className="relative h-12 min-w-0 flex items-start justify-center px-0 pt-1.5 focus:outline-none"
                >
                  <span
                    className={cn(
                      'h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-sm transition-colors',
                      !today && !selected && 'text-foreground',
                      today && !selected && 'font-semibold',
                      selected && today && 'text-white',
                      selected && !today && 'bg-foreground text-background',
                    )}
                    style={mobileDayNumberStyle(selected, today)}
                  >
                    <span className="translate-y-px">{format(day, 'd')}</span>
                  </span>
                  {count > 0 && (
                    <span
                      data-event-dot
                      aria-hidden
                      className="absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-muted-foreground"
                    />
                  )}
                </Button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Localized one-letter weekday headers ("M", "T", …), starting on WEEK_STARTS_ON. */
function weekdayInitials(): { day: string; initial: string }[] {
  const days = getTranslations('weldcalendar').bookingEditorDays;
  return orderWeekdays([days.sun, days.mon, days.tue, days.wed, days.thu, days.fri, days.sat]).map((day) => ({
    day,
    initial: day.charAt(0).toUpperCase(),
  }));
}

function MobileMonthView({
  currentDate,
  events,
  onSelectDay,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  /** Called with the tapped day; the parent opens that day's view. */
  onSelectDay: (d: Date) => void;
}>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // One pass over the events (multi-day ones count on each day they cover);
  // every month block looks its days up in this map.
  const eventCounts = useMemo(() => countEventsByDay(events), [events]);

  // A fixed window of months around "now" — frozen at mount so updates to
  // `currentDate` (tapping a date in the scroll) don't shift the list.
  const months = useMemo(() => {
    const anchor = startOfMonth(new Date());
    const list: Date[] = [];
    for (let i = -MOBILE_MONTHS_BACK; i <= MOBILE_MONTHS_FORWARD; i++) list.push(addMonths(anchor, i));
    return list;
  }, []);

  // On mount, snap the scroll to the current month's block so the user lands
  // on "today" rather than a year ago. Runs once.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const targetKey = format(startOfMonth(new Date()), 'yyyy-MM');
    const el = container.querySelector(`[data-month-key="${targetKey}"]`) as HTMLElement | null;
    if (el) container.scrollTop = el.offsetTop;
  }, []);

  // Single-letter weekday header, starting on WEEK_STARTS_ON.
  const dayLetters = weekdayInitials();

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Sticky weekday header */}
      <div className="grid grid-cols-7 border-b shrink-0 bg-background">
        {dayLetters.map(({ day, initial }) => (
          <div
            key={day}
            className="text-center text-[11px] font-medium text-muted-foreground py-2 tracking-wide"
          >
            {initial}
          </div>
        ))}
      </div>

      {/* Continuous scroll of months. Auto-scrolled to "this month" on mount. */}
      <div
        ref={scrollRef}
        // Positioned, so a month's `offsetTop` counts from the top of this list.
        className="relative flex-1 min-h-0 overflow-y-auto"
      >
        {months.map((m) => (
          <MobileMonthBlock
            key={format(m, 'yyyy-MM')}
            month={m}
            currentDate={currentDate}
            eventCounts={eventCounts}
            onSelectDay={onSelectDay}
          />
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Week View
// ============================================================================

/** Height in px of one hour row: 24 rows fill the scroll container, never
 *  below 48px. Re-measures when the container resizes. */
function useFittedHourHeight(containerRef: React.RefObject<HTMLDivElement | null>): number {
  const [hourHeight, setHourHeight] = useState(48);

  useEffect(() => {
    const updateHeight = () => {
      if (containerRef.current) {
        const available = containerRef.current.clientHeight;
        const calculated = Math.max(48, Math.floor(available / 24));
        setHourHeight(calculated);
      }
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [containerRef]);

  return hourHeight;
}

/** Room kept above the first working hour when a grid opens on it. */
const HOURS_ABOVE_START = 0.5;

/**
 * Opens a time grid on the part of the day that matters, instead of at
 * midnight: around the current time when today is one of its days, else at the
 * start of the working hours. Only on opening; from there the person scrolls.
 */
function useOpenAtRelevantHour(
  containerRef: React.RefObject<HTMLDivElement | null>,
  days: Date[],
  workingHours: WorkingHours | null | undefined,
) {
  const openingRef = useRef({ days, workingHours });
  useLayoutEffect(() => {
    const container = containerRef.current;
    const body = container?.firstElementChild;
    if (!container || !body) return;
    const { days: shown, workingHours: hours } = openingRef.current;
    const hourHeight = body.scrollHeight / 24;
    const now = new Date();
    if (shown.some((day) => isSameDay(day, now))) {
      container.scrollTop = (now.getHours() + now.getMinutes() / 60) * hourHeight - container.clientHeight / 3;
      return;
    }
    const firstHour = HOURS.find((hour) => shown.some((day) => isWorkingHour(day, hour, hours))) ?? 9;
    container.scrollTop = (firstHour - HOURS_ABOVE_START) * hourHeight;
  }, [containerRef]);
}

function WeekView({
  currentDate,
  events,
  calendarColorMap,
  onSelectEvent,
  onSelectSlot,
  selectedDate,
  selectedEndDate,
  selectedType,
  selectedColor,
  onEventDrop,
  workingHours,
  onPreviewMouseDown,
  onPreviewResize,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  selectedDate?: Date;
  selectedEndDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
  workingHours?: WorkingHours | null;
  onPreviewMouseDown?: (e: React.MouseEvent) => void;
  onPreviewResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const weekStart = startOfWeek(currentDate, { weekStartsOn: WEEK_STARTS_ON });
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const containerRef = useRef<HTMLDivElement>(null);
  useOpenAtRelevantHour(containerRef, days, workingHours);
  const hourHeight = useFittedHourHeight(containerRef);

  const { handleCellMouseDown, isSlotDragging, slotSelection } = useSlotDrag({
    hourHeight,
    onSelectSlot,
  });

  const { handleResizeStart, resizeState, isResizing, justResizedRef } = useEventResize({
    hourHeight,
    onResize: onEventDrop,
  });

  const { handleDragStart: handleEventDragStart, dragState, justDraggedRef } = useEventDrag({
    hourHeight,
    onDrop: onEventDrop,
  });

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Day headers + time labels: shared primitives so design stays in
          lockstep with the booking calendars. */}
      <WeekDayHeader days={days} />

      <AllDayRow
        days={days}
        events={events}
        getColor={(e) => getEventColor(e, calendarColorMap)}
        onSelectEvent={onSelectEvent}
        allDayLabel={t.calendarView.allDay}
        autoScheduledLabel={t.viewExtras.autoScheduled}
        previewStart={selectedDate}
        previewEnd={selectedEndDate}
        previewColor={selectedColor}
      />

      <div ref={containerRef} className="flex-1 min-h-0 overflow-y-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        <div className="grid [grid-template-columns:var(--cal-time-label-width,72px)_repeat(7,1fr)] relative" style={{ minHeight: '100%' }}>
          <TimeLabelColumn hourHeight={hourHeight} timeFormat={timeFormat} />

          {/* Day columns */}
          {days.map((day) => {
            const dayKey = format(day, 'yyyy-MM-dd');
            const today = isToday(day);
            const dayEvents = timedEventsForDay(events, day);
            const placements = layoutDayTimedEvents(dayEvents, hourHeight);

            return (
              <div key={dayKey} data-day-col={dayKey} className={cn(
                'border-r border-border last:border-r-0 relative',
                today && 'bg-primary/[0.01]',
              )}>
                {/* Hour lines */}
                {HOURS.map((hour) => (
                  <div
                    key={hour}
                    role="presentation"
                    data-calendar-cell
                    className={cn(
                      'border-b border-border cursor-pointer hover:bg-accent/40 transition-colors',
                      !isWorkingHour(day, hour, workingHours) && 'bg-zinc-50/60 dark:bg-zinc-900/30',
                    )}
                    style={{ height: hourHeight }}
                    onMouseDown={(e) => { if (!dragState && !isResizing) handleCellMouseDown(day, hour, e); }}
                  />
                ))}

                {/* Current time indicator */}
                {today && <CurrentTimeIndicator hourHeight={hourHeight} />}

                {/* Events */}
                {dayEvents.map(({ event: evt, segment }, i) => {
                  const isDragging = dragState?.event.id === evt.id;
                  const isEventResizing = resizeState?.event.id === evt.id;
                  // Only the segment on the event's own start day can be moved
                  // or resized; continuation segments are display-only.
                  const editable = !segment.continuesBefore;
                  return (
                    <TimeSlotEvent
                      key={evt.id || i}
                      event={evt}
                      segment={segment}
                      placement={placements[i]}
                      color={getEventColor(evt, calendarColorMap)}
                      onClick={(e) => { if (!dragState && !isSlotDragging && !isResizing && !justDraggedRef.current && !justResizedRef.current) onSelectEvent(evt, e); }}
                      hourHeight={hourHeight}
                      onDragStart={editable ? (e) => handleEventDragStart(evt, e) : undefined}
                      onResizeTopStart={editable ? (e) => handleResizeStart(evt, 'top', e) : undefined}
                      onResizeBottomStart={editable && !segment.continuesAfter ? (e) => handleResizeStart(evt, 'bottom', e) : undefined}
                      dimmed={isDragging || isEventResizing}
                    />
                  );
                })}

                {/* Drag ghost */}
                {dragState && dragState.ghostDayKey === dayKey && (
                  <DragGhost
                    event={dragState.event}
                    color={getEventColor(dragState.event, calendarColorMap)}
                    top={dragState.ghostTop}
                    duration={dragState.duration}
                    hourHeight={hourHeight}
                  />
                )}

                {/* Resize ghost */}
                {resizeState && resizeState.dayKey === dayKey && (
                  <ResizeGhost
                    event={resizeState.event}
                    color={getEventColor(resizeState.event, calendarColorMap)}
                    top={resizeState.topPx}
                    height={resizeState.heightPx}
                    start={resizeState.start}
                    end={resizeState.end}
                  />
                )}

                {/* Slot-drag selection preview */}
                {slotSelection && slotSelection.dayKey === dayKey && (
                  <SlotDragPreview
                    topPx={slotSelection.topPx}
                    heightPx={slotSelection.heightPx}
                    startTime={slotSelection.startTime}
                    endTime={slotSelection.endTime}
                  />
                )}

                {/* Preview block */}
                {!dragState && !isSlotDragging && !isResizing && selectedDate && (
                  <TimeSlotPreview
                    day={day}
                    date={selectedDate}
                    endDate={selectedEndDate}
                    type={selectedType}
                    color={selectedColor}
                    hourHeight={hourHeight}
                    onMouseDown={onPreviewMouseDown}
                    onResize={onPreviewResize}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Day View
// ============================================================================

function DayView({
  currentDate,
  events,
  calendarColorMap,
  onSelectEvent,
  onSelectSlot,
  selectedDate,
  selectedEndDate,
  selectedType,
  selectedColor,
  onEventDrop,
  workingHours,
  onPreviewMouseDown,
  onPreviewResize,
  hideHeader,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  selectedDate?: Date;
  selectedEndDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
  workingHours?: WorkingHours | null;
  onPreviewMouseDown?: (e: React.MouseEvent) => void;
  onPreviewResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
  /** Suppress the built-in day header. Used by MobileWeekTimelineView which
   *  renders its own week-strip header above the timeline. */
  hideHeader?: boolean;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const dayKey = format(currentDate, 'yyyy-MM-dd');
  const dayEvents = timedEventsForDay(events, currentDate);
  const rowDays = useMemo(() => [currentDate], [currentDate]);

  const containerRef = useRef<HTMLDivElement>(null);
  useOpenAtRelevantHour(containerRef, rowDays, workingHours);
  const hourHeight = useFittedHourHeight(containerRef);
  const placements = layoutDayTimedEvents(dayEvents, hourHeight);

  const { handleCellMouseDown, isSlotDragging, slotSelection } = useSlotDrag({
    hourHeight,
    onSelectSlot,
  });

  const { handleResizeStart: handleDayResizeStart, resizeState: dayResizeState, isResizing: isDayResizing, justResizedRef: justDayResizedRef } = useEventResize({
    hourHeight,
    onResize: onEventDrop,
  });

  const { handleDragStart: handleEventDragStart, dragState, justDraggedRef } = useEventDrag({
    hourHeight,
    onDrop: onEventDrop,
  });

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Day header */}
      {!hideHeader && <WeekDayHeader days={[currentDate]} />}

      <AllDayRow
        days={rowDays}
        events={events}
        getColor={(e) => getEventColor(e, calendarColorMap)}
        onSelectEvent={onSelectEvent}
        allDayLabel={t.calendarView.allDay}
        autoScheduledLabel={t.viewExtras.autoScheduled}
        previewStart={selectedDate}
        previewEnd={selectedEndDate}
        previewColor={selectedColor}
      />

      {/* Time grid */}
      <div ref={containerRef} className="flex-1 min-h-0 overflow-y-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        <div className="grid [grid-template-columns:var(--cal-time-label-width,72px)_1fr] relative" style={{ minHeight: '100%' }}>
        <TimeLabelColumn hourHeight={hourHeight} timeFormat={timeFormat} />

        {/* Day column */}
        <div className="relative" data-day-col={dayKey}>
          {HOURS.map((hour) => (
            <div
              key={hour}
              role="presentation"
              data-calendar-cell
              className={cn(
                'border-b border-border cursor-pointer hover:bg-accent/40 transition-colors',
                !isWorkingHour(currentDate, hour, workingHours) && 'bg-zinc-50/60 dark:bg-zinc-900/30',
              )}
              style={{ height: hourHeight }}
              onMouseDown={(e) => { if (!dragState && !isDayResizing) handleCellMouseDown(currentDate, hour, e); }}
            />
          ))}

          {isToday(currentDate) && <CurrentTimeIndicator hourHeight={hourHeight} />}

          {dayEvents.map(({ event: evt, segment }, i) => {
            const isDragging = dragState?.event.id === evt.id;
            const isEventResizing = dayResizeState?.event.id === evt.id;
            // Only the segment on the event's own start day can be moved or
            // resized; continuation segments are display-only.
            const editable = !segment.continuesBefore;
            return (
              <TimeSlotEvent
                key={evt.id || i}
                event={evt}
                segment={segment}
                placement={placements[i]}
                color={getEventColor(evt, calendarColorMap)}
                onClick={(e) => { if (!dragState && !isSlotDragging && !isDayResizing && !justDraggedRef.current && !justDayResizedRef.current) onSelectEvent(evt, e); }}
                hourHeight={hourHeight}
                onDragStart={editable ? (e) => handleEventDragStart(evt, e) : undefined}
                onResizeTopStart={editable ? (e) => handleDayResizeStart(evt, 'top', e) : undefined}
                onResizeBottomStart={editable && !segment.continuesAfter ? (e) => handleDayResizeStart(evt, 'bottom', e) : undefined}
                dimmed={isDragging || isEventResizing}
              />
            );
          })}

          {/* Drag ghost */}
          {dragState && (
            <DragGhost
              event={dragState.event}
              color={getEventColor(dragState.event, calendarColorMap)}
              top={dragState.ghostTop}
              duration={dragState.duration}
              hourHeight={hourHeight}
            />
          )}

          {/* Resize ghost */}
          {dayResizeState && (
            <ResizeGhost
              event={dayResizeState.event}
              color={getEventColor(dayResizeState.event, calendarColorMap)}
              top={dayResizeState.topPx}
              height={dayResizeState.heightPx}
              start={dayResizeState.start}
              end={dayResizeState.end}
            />
          )}

          {/* Slot-drag selection preview */}
          {slotSelection && (
            <SlotDragPreview
              topPx={slotSelection.topPx}
              heightPx={slotSelection.heightPx}
              startTime={slotSelection.startTime}
              endTime={slotSelection.endTime}
            />
          )}

          {/* Preview block */}
          {!dragState && !isSlotDragging && !isDayResizing && selectedDate && (
            <TimeSlotPreview
              day={currentDate}
              date={selectedDate}
              endDate={selectedEndDate}
              type={selectedType}
              color={selectedColor}
              hourHeight={hourHeight}
              onMouseDown={onPreviewMouseDown}
              onResize={onPreviewResize}
            />
          )}
        </div>
      </div>
      </div>
    </div>
  );
}

// ============================================================================
// Shared Components
// ============================================================================

function TimeSlotEvent({
  event,
  segment,
  color,
  onClick,
  hourHeight = 48,
  onDragStart,
  onResizeTopStart,
  onResizeBottomStart,
  dimmed,
  placement,
}: Readonly<{
  event: CalendarEvent;
  /** The part of the event on this day's column; omit to draw it from its own start. */
  segment?: TimedSegment;
  /** Column inside a cluster of overlapping events; omit for the full column width. */
  placement?: TimedPlacement;
  color: string;
  /** Opens the event: a click (its mouse event) or Enter / Space (none). */
  onClick: (e?: React.MouseEvent) => void;
  hourHeight?: number;
  onDragStart?: (e: React.MouseEvent) => void;
  onResizeTopStart?: (e: React.MouseEvent) => void;
  onResizeBottomStart?: (e: React.MouseEvent) => void;
  dimmed?: boolean;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  // The event's real times, shown in the label even on a continuation segment.
  const eventStart = new Date(event.startTime);
  const eventEnd = event.endTime ? new Date(event.endTime) : new Date(eventStart.getTime() + 60 * 60 * 1000);
  // Position comes from the segment (clipped to this day) when the event spans
  // midnight, otherwise from the event itself.
  const { start: startDate, end: endDate } = timedBlockRange(event, segment);
  const startHour = startDate.getHours() + startDate.getMinutes() / 60;
  const duration = blockClockMinutes({ start: startDate, end: endDate });
  const topPx = startHour * hourHeight;
  // Events live in their START day's column, so an event that runs past
  // midnight (or is simply very long) must be clamped to the bottom of the
  // 24-hour grid — otherwise it spills below the final 12 AM gridline and out
  // of the calendar. Keep at least the 22px min so a sliver near midnight stays
  // clickable.
  const maxHeightPx = Math.max(24 * hourHeight - topPx, 22);
  const heightPx = Math.min(Math.max((duration / 60) * hourHeight, 22), maxHeightPx);

  const mouseDownPos = useRef<{ x: number; y: number } | null>(null);
  const holdCleanupRef = useRef<(() => void) | null>(null);

  // Auto-scheduled blocks carry a visible, labelled marker; pinned task /
  // activity blocks keep their pin.
  const isAutoScheduled = event.autoScheduled === true;
  const isPinned = event.autoScheduled === false && (event.sourceType === 'task' || event.sourceType === 'activity');

  const statusKind = eventStatusKind(event);
  const statusLabel =
    statusKind === 'cancelled'
      ? t.calendarView.filterStatusCancelled
      : statusKind === 'tentative'
        ? t.calendarView.filterStatusTentative
        : undefined;
  // Overlapping events share the column width; a lone event keeps all of it
  // (3px gutters either side).
  const horizontal = timedBlockHorizontalStyle(placement ?? { column: 0, columnCount: 1 });
  const narrow = placement !== undefined && placement.columnCount > 1;

  return (
    <div
      role="button"
      // Reachable by keyboard: Enter / Space opens the event.
      tabIndex={dimmed ? -1 : 0}
      aria-label={statusLabel ? `${event.title} (${statusLabel})` : event.title}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      title={statusLabel}
      data-status={statusLabel ? statusKind : undefined}
      className={cn(
        "absolute rounded-[6px] py-1.5 text-[12px] leading-tight overflow-hidden hover:brightness-95 transition-[filter,opacity] z-[2] hover:z-[3] border border-white/10 text-left items-start justify-start select-none group/event",
        narrow ? "px-1.5" : "px-2.5",
        statusSurfaceClass(statusKind),
        dimmed && "opacity-40 pointer-events-none",
      )}
      style={{
        backgroundColor: color,
        color: eventTextColor(color),
        ...statusSurfaceStyle(statusKind),
        ...horizontal,
        top: `${topPx}px`,
        height: `${heightPx}px`,
        minHeight: `${MIN_BLOCK_PX}px`,
        cursor: 'pointer',
      }}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        mouseDownPos.current = { x: e.clientX, y: e.clientY };

        if (!onDragStart) return;
        // Hold-to-drag: release within 150ms = click, hold longer + move = drag
        const origEvent = e;
        let armed = false;
        const holdTimer = setTimeout(() => { armed = true; }, 150);
        const onMove = (me: MouseEvent) => {
          if (!armed) return;
          const dx = Math.abs(me.clientX - (mouseDownPos.current?.x ?? 0));
          const dy = Math.abs(me.clientY - (mouseDownPos.current?.y ?? 0));
          if (dx + dy > 5) {
            cleanupHold();
            mouseDownPos.current = null;
            onDragStart(origEvent);
          }
        };
        const onUp = () => { cleanupHold(); };
        const cleanupHold = () => {
          clearTimeout(holdTimer);
          holdCleanupRef.current = null;
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        holdCleanupRef.current = cleanupHold;
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }}
      onMouseUp={(e) => {
        // Always clean up hold-to-drag listeners first
        holdCleanupRef.current?.();
        if (!mouseDownPos.current) return;
        e.stopPropagation();
        onClick(e);
        mouseDownPos.current = null;
      }}
    >
      {/* Resize handle at top edge */}
      {onResizeTopStart && heightPx >= 22 && (
        <div
          role="presentation"
          className="absolute top-0 left-0 right-0 h-2.5 cursor-ns-resize z-10"
          onMouseDown={(e) => {
            e.stopPropagation();
            mouseDownPos.current = null;
            onResizeTopStart(e);
          }}
        >
          <div className="absolute top-1 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-full bg-white/30 opacity-0 group-hover/event:opacity-100 transition-opacity" />
        </div>
      )}
      {/* Auto-schedule / pin state indicator */}
      {isAutoScheduled && (
        <span
          title={t.viewExtras.autoScheduled}
          className="absolute top-1 right-1.5 opacity-80"
        >
          <Sparkles className="h-2.5 w-2.5" aria-hidden />
          <span className="sr-only">{t.viewExtras.autoScheduled}</span>
        </span>
      )}
      {isPinned && (
        <span className="absolute top-1 right-1.5 opacity-70" aria-hidden>
          <Pin className="h-2.5 w-2.5" />
        </span>
      )}
      <span className={cn("font-semibold truncate block pr-4", statusTitleClass(statusKind))}>{event.title}</span>
      {heightPx > 30 && (
        <span className="text-[12px] block mt-[3px] truncate">
          {formatBlockTimeRange(eventStart, eventEnd, timeFormat)}
        </span>
      )}
      {/* Resize handle at bottom edge */}
      {onResizeBottomStart && heightPx >= 22 && (
        <div
          role="presentation"
          className="absolute bottom-0 left-0 right-0 h-2.5 cursor-ns-resize z-10"
          onMouseDown={(e) => {
            e.stopPropagation();
            mouseDownPos.current = null;
            onResizeBottomStart(e);
          }}
        >
          <div className="absolute bottom-1 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-full bg-white/30 opacity-0 group-hover/event:opacity-100 transition-opacity" />
        </div>
      )}
    </div>
  );
}

function DragGhost({
  event,
  color,
  top,
  duration,
  hourHeight,
}: Readonly<{
  event: CalendarEvent;
  color: string;
  top: number;
  duration: number;
  hourHeight: number;
}>) {
  const timeFormat = useTimeFormat();
  const heightPx = Math.max((duration / 60) * hourHeight, 22);
  const hours = Math.floor(top / hourHeight);
  const minutes = Math.round(((top % hourHeight) / hourHeight) * 60 / 15) * 15;
  const ghostDate = new Date();
  ghostDate.setHours(hours, minutes, 0, 0);

  const ghostEnd = new Date(ghostDate.getTime() + duration * 60000);

  return (
    <div
      className="absolute left-[3px] right-[3px] rounded-[6px] px-2.5 py-1.5 text-[12px] leading-tight overflow-hidden z-[4] shadow-lg border-2 border-white/30 pointer-events-none"
      style={{
        backgroundColor: color,
        color: eventTextColor(color),
        top: `${top}px`,
        height: `${heightPx}px`,
        minHeight: '22px',
        opacity: 0.85,
      }}
    >
      <span className="font-semibold truncate block">{event.title}</span>
      {heightPx > 30 && (
        <span className="text-[12px] block mt-[3px]">
          {formatBlockTimeRange(ghostDate, ghostEnd, timeFormat)}
        </span>
      )}
    </div>
  );
}

function ResizeGhost({
  event,
  color,
  top,
  height,
  start,
  end,
}: Readonly<{
  event: CalendarEvent;
  color: string;
  top: number;
  height: number;
  start: Date;
  end: Date;
}>) {
  const timeFormat = useTimeFormat();
  const heightPx = Math.max(height, 22);

  return (
    <div
      className="absolute left-[3px] right-[3px] rounded-[6px] px-2.5 py-1.5 text-[12px] leading-tight overflow-hidden z-[4] shadow-lg border-2 border-white/30 pointer-events-none"
      style={{
        backgroundColor: color,
        color: eventTextColor(color),
        top: `${top}px`,
        height: `${heightPx}px`,
        minHeight: '22px',
        opacity: 0.85,
      }}
    >
      <span className="font-semibold truncate block">{event.title}</span>
      {heightPx > 30 && (
        <span className="text-[12px] block mt-[3px]">
          {formatBlockTimeRange(start, end, timeFormat)}
        </span>
      )}
    </div>
  );
}

function CurrentTimeIndicator({ hourHeight = 48 }: Readonly<{ hourHeight?: number }>) {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const hours = now.getHours() + now.getMinutes() / 60;
  const topPx = hours * hourHeight;

  return (
    <div
      className="absolute left-0 right-0 z-[3] pointer-events-none"
      style={{ top: `${topPx}px` }}
    >
      <div className="flex items-center">
        <div className="w-2.5 h-2.5 rounded-full bg-red-500 -ml-[5px]" />
        <div className="flex-1 h-[2px] bg-red-500" />
      </div>
    </div>
  );
}

// ============================================================================
// WeldMeet brand glyph — inlined from public/assets/images/weldmeet/icon.svg
// so the field-row component can pass it as a React component (same signature
// as the lucide icons it sits beside). Uses `currentColor` so it picks up the
// `text-muted-foreground` class from the row, matching every other icon.
// ============================================================================

function WeldMeetIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 226.81 136.55"
      className={cn(className, 'opacity-70')}
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M184,49.96l28.37-25.69c5.55-5.03,14.44-1.09,14.44,6.4v75.21c0,7.49-8.88,11.43-14.44,6.4l-28.37-25.69c-1.5-1.36-2.35-3.28-2.35-5.31v-26.03c0-2.02.85-3.95,2.35-5.31Z"
      />
      <rect fill="currentColor" x="0" y="0" width="167.65" height="136.55" rx="36.74" ry="36.74" />
    </svg>
  );
}

// ============================================================================
// Event Detail Panel — in-flow right panel matching ObjectPanelHost /
// FloatingDrawer. Portaled into `#weldcalendar-event-panel-slot` (ModuleContent
// aside) so it sits as a flex-row sibling of the calendar content card —
// same layout CRM/Flow object panels use.
// ============================================================================

/** An attendee as the panel sends it to the API (status / role stay as stored server-side). */
type EventAttendeeInput = { email: string; name?: string };

export function EventDetailPanel({
  event,
  isOpen,
  calendars,
  calendarColorMap,
  width,
  onClose,
  onEdit,
}: Readonly<{
  event: CalendarEvent | null;
  isOpen: boolean;
  calendars: UserCalendar[];
  calendarColorMap: Record<string, string>;
  width: number;
  onClose: () => void;
  onEdit: () => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const deleteEvent = useDeleteCalendarEvent();
  const updateEvent = useUpdateCalendarEvent();
  const { saveEventWithWeldMeet } = useAutoCreateWeldMeeting();
  // Guests: "notify" dialog. Guestless: a plain confirmation.
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  // Guest the user is about to remove (asks whether to notify first).
  const [guestToRemove, setGuestToRemove] = useState<{ name: string; next: EventAttendeeInput[] } | null>(null);
  const [isCreatingMeeting, setIsCreatingMeeting] = useState(false);
  const creatingMeetingRef = useRef(false);
  // The selector popovers close as soon as a value is picked.
  const [openSelector, setOpenSelector] = useState<'type' | 'calendar' | 'priority' | 'status' | null>(null);
  // Status picked on an event with guests, held until "notify them?" is answered.
  // Kept after the dialog closes so its copy does not flip while it fades out.
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [showStatusDialog, setShowStatusDialog] = useState(false);

  // Resolve the ModuleContent aside portal target. Layout mounts first, so
  // this is usually available on the first layout effect; we still re-check
  // when opening in case the slot wasn't ready yet.
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setPanelSlot(document.getElementById('weldcalendar-event-panel-slot'));
  }, [isOpen]);

  // Local mirror of the title — we want optimistic updates and to keep the
  // editable cell stable while the API request is in-flight. The prop-sync
  // effect ONLY re-runs when the underlying prop changes (not when isEditing
  // flips), so flipping out of edit mode doesn't clobber the just-typed text
  // before the mutation result lands. Mirrors EditableTitle in TaskDetailPanel.
  const [titleDraft, setTitleDraft] = useState(event?.title ?? '');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const titleRef = useRef<HTMLDivElement>(null);
  const isEditingTitleRef = useRef(isEditingTitle);
  useEffect(() => { isEditingTitleRef.current = isEditingTitle; }, [isEditingTitle]);
  useEffect(() => {
    if (isEditingTitleRef.current) return;
    setTitleDraft(event?.title ?? '');
  }, [event?.title]);

  // Seed + focus + caret-at-end the moment we flip into edit mode. Layout
  // effect (not regular effect) so it runs synchronously after the DOM commit
  // and the user's first click actually lands the caret — no need to click
  // twice.
  useLayoutEffect(() => {
    if (!isEditingTitle) return;
    const el = titleRef.current;
    if (!el) return;
    el.textContent = titleDraft;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditingTitle]);

  const handleTitleSave = useCallback(() => {
    const next = (titleRef.current?.textContent ?? titleDraft).trim();
    setIsEditingTitle(false);
    if (!event?.id || !next || next === event.title) {
      if (titleRef.current) titleRef.current.textContent = event?.title ?? '';
      return;
    }
    setTitleDraft(next);
    updateEvent.mutate(
      { id: event.id, data: { title: next } },
      {
        onError: () => {
          setTitleDraft(event.title);
          toast.error(t.eventPreview.updateFailed);
        },
      },
    );
  }, [event, titleDraft, updateEvent, t.eventPreview.updateFailed]);

  // Description: same optimistic-edit pattern as the title — click to enter
  // edit mode, Enter or blur to commit, Escape to cancel. Mirrors the task
  // panel's DescriptionField visually (same wrapper + text classes) so the
  // sizing and spacing match exactly. The prop-sync effect uses an isEditing
  // ref instead of a dep so committing the edit (which flips isEditing to
  // false) doesn't immediately clobber the typed text with the stale prop.
  const [descriptionDraft, setDescriptionDraft] = useState(event?.description ?? '');
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  // A textarea (not a contentEditable): Enter then yields real "\n"s, where a
  // contentEditable's `<div>` per line flattens to "First lineSecond line".
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const skipDescriptionSaveRef = useRef(false);
  const isEditingDescriptionRef = useRef(isEditingDescription);
  useEffect(() => { isEditingDescriptionRef.current = isEditingDescription; }, [isEditingDescription]);
  useEffect(() => {
    if (isEditingDescriptionRef.current) return;
    setDescriptionDraft(event?.description ?? '');
  }, [event?.description]);

  // Focus and put the caret at the end the moment we flip into edit mode.
  // useLayoutEffect runs synchronously after DOM commit so the caret lands on
  // the user's first click — no need to click twice to start typing.
  useLayoutEffect(() => {
    if (!isEditingDescription) return;
    const el = descriptionRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [isEditingDescription]);

  // Auto-grow with the text, so the field is as tall as the description.
  useLayoutEffect(() => {
    const el = descriptionRef.current;
    if (!el || !isEditingDescription) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [descriptionDraft, isEditingDescription]);

  const handleDescriptionSave = useCallback(() => {
    setIsEditingDescription(false);
    // Escape cancelled the edit: the blur that follows must not save it.
    if (skipDescriptionSaveRef.current) {
      skipDescriptionSaveRef.current = false;
      return;
    }
    // Interior line breaks are kept; only the outer whitespace goes.
    const next = descriptionDraft.replaceAll('\r\n', '\n').trim();
    if (!event?.id || next === (event.description ?? '')) {
      setDescriptionDraft(event?.description ?? '');
      return;
    }
    setDescriptionDraft(next);
    updateEvent.mutate(
      // '' clears the description (the API stores it as an empty value).
      { id: event.id, data: { description: next } },
      {
        onError: () => {
          setDescriptionDraft(event.description ?? '');
          toast.error(t.eventPreview.updateFailed);
        },
      },
    );
  }, [event, descriptionDraft, updateEvent, t.eventPreview.updateFailed]);

  // Closed / no event / no portal target → render nothing (in-flow panels
  // don't keep an off-screen translate-x shell; ObjectPanelHost / FloatingDrawer
  // work the same way).
  if (!isOpen || !event || !panelSlot) return null;

  const color = getEventColor(event, calendarColorMap);
  const calendar = calendars.find((c) => c.id === event.calendarId);
  const hasAttendees = !!event.attendees?.length;
  // The same names as the toolbar filter, so a type / priority / status reads the
  // same everywhere. The stored priority (including "normal") is shown rather
  // than a "Set priority" placeholder.
  const typeLabels = getEventTypeLabels(t.calendarView);
  const priorityLabels = getEventPriorityLabels(t.calendarView);
  const statusLabels = getEventStatusLabels(t.calendarView);
  const typeOptions = getEventTypeOptions(t.calendarView);
  const priorityOptions = getEventPriorityOptions(t.calendarView);
  const statusOptions = getEventStatusOptions(t.calendarView);
  // Only calendars the user may write to can take the event (the API answers 403 otherwise);
  // the one it is on stays listed so the current value is always visible.
  const movableCalendars = calendars.filter(
    (c) => c.id === event.calendarId || c.isOwn || c.permission === 'edit' || c.permission === 'manage',
  );

  const startEditingDescription = () => {
    skipDescriptionSaveRef.current = false;
    setIsEditingDescription(true);
  };

  /** One field of the event; the selector popover closes and a failure is reported. */
  const patchEvent = (data: CalendarEventInput, failureMessage: string = t.eventPreview.updateFailed) => {
    setOpenSelector(null);
    if (!event.id) return;
    updateEvent.mutate({ id: event.id, data }, { onError: () => toast.error(failureMessage) });
  };

  /**
   * Cancelling an event, or putting a cancelled one back on, changes whether
   * its guests should turn up: ask whether to tell them first, like delete and
   * the edit dialog do. Confirmed <-> tentative saves at once.
   */
  const handleStatusPick = (value: string) => {
    const current = event.status ?? 'confirmed';
    const crossesCancelled = value !== current && (value === 'cancelled' || current === 'cancelled');
    if (!hasAttendees || !crossesCancelled) {
      patchEvent({ status: value });
      return;
    }
    setOpenSelector(null);
    setPendingStatus(value);
    setShowStatusDialog(true);
  };

  const handleStatusConfirm = (sendNotification: boolean) => {
    setShowStatusDialog(false);
    if (!event.id || !pendingStatus) return;
    updateEvent.mutate(
      { id: event.id, data: { status: pendingStatus }, sendNotification },
      { onError: () => toast.error(t.eventPreview.updateFailed) },
    );
  };

  const handleDelete = async (sendNotification?: boolean) => {
    if (!event.id) return;
    try {
      await deleteEvent.mutateAsync({ id: event.id, sendNotification });
      toast.success(t.eventPreview.eventDeleted);
      onClose();
    } catch {
      toast.error(t.eventPreview.deleteFailed);
    }
  };

  /** Removes (or adds / clears) guests; `sendNotification` is the answer to "let them know?". */
  const saveAttendees = (next: EventAttendeeInput[], sendNotification: boolean) => {
    if (!event.id) return;
    updateEvent.mutate(
      { id: event.id, data: { attendees: next }, sendNotification },
      { onError: () => toast.error(t.eventPreview.updateFailed) },
    );
  };

  /**
   * Adds the event's WeldMeet link. It goes through the same path as the quick-
   * create card: the meeting is created with the event's times and guests and
   * linked to it by the same update (`weldMeetingId`), so deleting the event
   * cancels the meeting instead of leaving an orphan.
   */
  const handleGenerateMeeting = async () => {
    if (!event.id || creatingMeetingRef.current) return;
    const eventId = event.id;
    creatingMeetingRef.current = true;
    setIsCreatingMeeting(true);
    try {
      await saveEventWithWeldMeet({
        title: event.title || t.misc.newMeetingTitle,
        start: event.startTime,
        end: event.endTime,
        attendees: event.attendees?.map((a) => ({ email: a.email, name: a.name ?? undefined })),
        settings: DEFAULT_WELDMEET_SETTINGS,
        saveEvent: async (meetingUrl, weldMeetingId) =>
          (
            await updateEvent.mutateAsync({
              id: eventId,
              data: { meetingUrl, isVirtual: true, weldMeetingId },
            })
          ).data,
      });
    } catch (err) {
      // A meeting that could not be created was already reported by the hook.
      if (!(err instanceof WeldMeetCreateError)) toast.error(t.eventPreview.updateFailed);
    } finally {
      creatingMeetingRef.current = false;
      setIsCreatingMeeting(false);
    }
  };

  const panel = (
    <dialog
      open
      className={cn(
        // <dialog> ships UA styles (absolute, auto margins, padding, fit-content
        // max sizes, CanvasText colour) that would pull the panel out of the
        // content row, so reset them and keep the layout identical to a div.
        'relative m-0 p-0 h-auto max-h-none max-w-none text-inherit',
        'flex flex-col overflow-hidden bg-background border-border max-md:border-t',
        // Desktop: in-flow column attached to the content on the shell
        // background (same shell as EntityDetailView panel mode).
        'md:h-full md:shrink-0 md:border-l',
        // Mobile: full-screen sheet below the mobile header.
        'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-[56px] max-md:z-50 max-md:!w-full',
        'animate-in slide-in-from-right fade-in-50 duration-200',
      )}
      style={{ width }}
      aria-modal="false"
    >
      <EventNotificationDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        onConfirm={async (sendNotification) => {
          await handleDelete(sendNotification);
          setShowDeleteDialog(false);
        }}
        isPending={deleteEvent.isPending}
        variant="delete"
      />

      <EventNotificationDialog
        open={showStatusDialog}
        onOpenChange={setShowStatusDialog}
        onConfirm={handleStatusConfirm}
        isPending={updateEvent.isPending}
        variant={pendingStatus === 'cancelled' ? 'cancel' : 'restore'}
      />

      {/* Guestless event: nobody to notify, but deleting still asks first. */}
      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.eventPreview.deleteConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.eventPreview.deleteConfirmDescription.replace('{title}', event.title || t.calendarView.untitled)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteEvent.isPending}>{t.eventPreview.deleteConfirmCancel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteEvent.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async (e) => {
                // Stay open until the request settled: a failure keeps the dialog (and the event) in view.
                e.preventDefault();
                await handleDelete();
                setShowDeleteConfirm(false);
              }}
            >
              {deleteEvent.isPending ? t.eventPreview.deleting : t.eventPreview.deleteConfirmAction}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Removing a guest asks whether to let them know. */}
      <AlertDialog open={!!guestToRemove} onOpenChange={(open) => { if (!open) setGuestToRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.eventPreview.removeGuestTitle.replace('{name}', guestToRemove?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.eventPreview.removeGuestDescription.replace('{name}', guestToRemove?.name ?? '')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel>{t.eventPreview.removeGuestCancel}</AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => {
                if (guestToRemove) saveAttendees(guestToRemove.next, false);
                setGuestToRemove(null);
              }}
            >
              {t.eventPreview.removeGuestSilently}
            </Button>
            <AlertDialogAction
              onClick={() => {
                if (guestToRemove) saveAttendees(guestToRemove.next, true);
                setGuestToRemove(null);
              }}
            >
              {t.eventPreview.removeGuestNotify}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Header — title + actions (3-dots dropdown + close X). Mirrors
          TaskDetailPanel's header geometry so both panels feel identical. */}
      <div className="group/header relative px-3 md:px-4 py-3 flex-shrink-0">
        <div className="absolute top-3 right-3 md:right-4 flex items-center gap-0.5 md:gap-1 flex-shrink-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                aria-label={t.eventPreview.moreActions}
                title={t.eventPreview.moreActions}
                className="p-1.5 hover:bg-muted data-[state=open]:bg-muted rounded-md transition-colors focus:outline-none focus-visible:outline-none"
              >
                <EllipsisVertical className="h-4 w-4 text-gray-500" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="h-4 w-4 mr-0.5" />
                {t.eventPreview.editEvent}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-red-600 focus:bg-red-50 focus:text-red-600 dark:focus:bg-red-950"
                onClick={() => (hasAttendees ? setShowDeleteDialog(true) : setShowDeleteConfirm(true))}
              >
                <Trash2 className="h-4 w-4 mr-0.5 text-red-600" />
                {t.eventPreview.deleteEvent}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            className="p-1.5 hover:bg-muted rounded-md transition-colors"
            onClick={onClose}
            title={t.misc.close}
          >
            <X className="h-4 w-4 text-gray-500" />
          </Button>
        </div>

        {/* Title row — color accent dot + editable title.
            pr-20 reserves space for the absolute-positioned action buttons. */}
        <div className="flex items-start gap-2 pr-20 min-w-0">
          <div
            className="h-3 w-3 rounded-[4px] shrink-0 mt-1.5"
            style={{ backgroundColor: color }}
          />
          <div
            ref={titleRef}
            role="textbox"
            aria-label={t.eventDialog.titlePlaceholder}
            tabIndex={0}
            contentEditable={isEditingTitle}
            suppressContentEditableWarning
            onClick={() => { if (!isEditingTitle) setIsEditingTitle(true); }}
            onBlur={isEditingTitle ? handleTitleSave : undefined}
            onKeyDown={(e) => {
              // Keyboard users enter edit mode with Enter (mouse users click).
              if (!isEditingTitle) {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setIsEditingTitle(true);
                }
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                (e.target as HTMLDivElement).blur();
              }
              if (e.key === 'Escape') {
                if (titleRef.current) titleRef.current.textContent = event.title;
                setIsEditingTitle(false);
              }
            }}
            className={cn(
              'text-[15px] font-medium leading-normal text-foreground break-words min-w-0 rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 border outline-none focus:outline-none focus-visible:outline-none whitespace-pre-wrap flex-1 transition-colors',
              isEditingTitle
                ? 'border-gray-400 dark:border-gray-500 cursor-text'
                : 'border-transparent hover:border-gray-200 dark:hover:border-gray-700 cursor-text',
            )}
          >
            {titleDraft}
          </div>
        </div>
      </div>

      {/* Description under title — matches TaskDetailPanel's DescriptionField
          display state: same outer wrapper padding, same hover-border affordance,
          same text sizing. Click anywhere on the box to edit inline; Enter or
          blur commits; Escape cancels. */}
      <div className="px-1 md:px-2 -mt-2 pb-3">
        <div
          className={cn(
            'relative w-full rounded-md border transition-colors overflow-hidden',
            isEditingDescription
              ? 'border-gray-400 dark:border-gray-500'
              : 'border-transparent hover:border-gray-200 dark:hover:border-gray-700 cursor-pointer',
          )}
        >
          {isEditingDescription ? (
            <textarea
              ref={descriptionRef}
              aria-label={t.eventPreview.addDescription}
              placeholder={t.eventPreview.addDescription}
              value={descriptionDraft}
              rows={1}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              onBlur={handleDescriptionSave}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  skipDescriptionSaveRef.current = true;
                  setDescriptionDraft(event.description ?? '');
                  setIsEditingDescription(false);
                  return;
                }
                // Enter inserts newlines (descriptions support multi-line) — only
                // Cmd/Ctrl+Enter commits early.
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              className="block w-full resize-none overflow-hidden text-sm leading-[1.5] px-2 py-1.5 bg-transparent outline-none break-words whitespace-pre-wrap min-h-[32px] text-muted-foreground"
            />
          ) : (
            <button
              type="button"
              aria-label={t.eventPreview.addDescription}
              onClick={startEditingDescription}
              className="block w-full text-left text-sm leading-[1.5] px-2 py-1.5 bg-transparent outline-none break-words whitespace-pre-wrap min-h-[32px] text-muted-foreground"
            >
              {descriptionDraft || t.eventPreview.addDescription}
            </button>
          )}
        </div>
      </div>

      {/* Tabs + content. Mirrors TaskDetailContent's layout: PageTabs row at the
          top with the field-visibility gear at the right, then the field rows
          below in a `space-y-1` stack. */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="overflow-hidden min-w-0">
          <PageTabs
            tabs={[
              { id: 'details', label: t.eventPreview.tabDetails, icon: ListCollapse },
            ]}
            activeTab="details"
            className="border-border"
            innerClassName="px-4"
          />

          <div className="p-4">
            <div className="space-y-1">
              {/* Type — popover selector */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <CircleDot className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldType}</span>
                </div>
                <Popover open={openSelector === 'type'} onOpenChange={(open) => setOpenSelector(open ? 'type' : null)}>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" className="h-8 px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
                      <span
                        className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 transition-shadow"
                        style={{ backgroundColor: `${color}20`, color }}
                      >
                        {labelFor(typeLabels, event.type)}
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-1" align="start">
                    {typeOptions.map(({ label, value }) => (
                      <Button
                        variant="ghost"
                        key={value}
                        onClick={() => patchEvent({ type: value })}
                        className="flex items-center justify-between w-full px-1.5 py-1.5 text-sm text-left hover:bg-muted rounded gap-3 min-w-[140px]"
                      >
                        <span>{label}</span>
                        {event.type === value && <Check className="h-3.5 w-3.5 text-primary" />}
                      </Button>
                    ))}
                  </PopoverContent>
                </Popover>
              </div>

              {/* Calendar — popover selector */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <CalendarDays className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldCalendar}</span>
                </div>
                <Popover open={openSelector === 'calendar'} onOpenChange={(open) => setOpenSelector(open ? 'calendar' : null)}>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" className="h-8 px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
                      {calendar ? (
                        <span className="inline-flex items-center gap-2 px-1.5 -mx-1.5 rounded ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 h-[22px] transition-shadow">
                          <div
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: calendar.color || '#3b82f6' }}
                          />
                          <span>{calendar.name}</span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground group-hover/field:underline">{t.eventPreview.setCalendar}</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-1" align="start">
                    {movableCalendars.map((cal) => (
                      <Button
                        variant="ghost"
                        key={cal.id}
                        onClick={() => {
                          if (cal.id === event.calendarId) {
                            setOpenSelector(null);
                            return;
                          }
                          patchEvent({ calendarId: cal.id }, t.eventPreview.calendarChangeFailed);
                        }}
                        className="flex items-center justify-between w-full px-1.5 py-1.5 text-sm text-left hover:bg-muted rounded gap-3 min-w-[160px]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <div className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: cal.color || '#3b82f6' }} />
                          {cal.name}
                        </span>
                        {event.calendarId === cal.id && <Check className="h-3.5 w-3.5 text-primary" />}
                      </Button>
                    ))}
                  </PopoverContent>
                </Popover>
              </div>

              {/* When — date/time editing is complex; click opens the full EventDialog */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <Clock className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldWhen}</span>
                </div>
                <Button
                  variant="ghost"
                  type="button"
                  onClick={onEdit}
                  className="h-auto min-h-8 min-w-0 px-0 whitespace-normal text-sm inline-flex items-center self-start group/field text-left hover:bg-transparent dark:hover:bg-transparent"
                >
                  {/* A long range (an event over two days) wraps rather than being clipped. */}
                  <span className="px-1.5 -ml-1.5 rounded ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 min-h-[22px] inline-flex items-center transition-shadow">
                    {formatEventWhen(event, timeFormat)}
                  </span>
                </Button>
              </div>

              {/* Priority — popover selector */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <Flag className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldPriority}</span>
                </div>
                <Popover open={openSelector === 'priority'} onOpenChange={(open) => setOpenSelector(open ? 'priority' : null)}>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" className="h-8 px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
                      {event.priority ? (
                        <span className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-muted ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 transition-shadow">
                          {labelFor(priorityLabels, event.priority)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground group-hover/field:underline">{t.eventPreview.setPriority}</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-1" align="start">
                    {priorityOptions.map(({ label, value }) => (
                      <Button
                        variant="ghost"
                        key={value}
                        onClick={() => patchEvent({ priority: value })}
                        className="flex items-center justify-between w-full px-1.5 py-1.5 text-sm text-left hover:bg-muted rounded gap-3 min-w-[140px]"
                      >
                        <span>{label}</span>
                        {event.priority === value && <Check className="h-3.5 w-3.5 text-primary" />}
                      </Button>
                    ))}
                  </PopoverContent>
                </Popover>
              </div>

              {/* Status — popover selector (confirmed / tentative / cancelled) */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <CircleDot className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldStatus}</span>
                </div>
                <Popover open={openSelector === 'status'} onOpenChange={(open) => setOpenSelector(open ? 'status' : null)}>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" className="h-8 px-0 text-sm text-left cursor-pointer inline-flex items-center self-start group/field hover:bg-transparent dark:hover:bg-transparent">
                      <span className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-muted ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 transition-shadow">
                        {labelFor(statusLabels, event.status ?? 'confirmed')}
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-1" align="start">
                    {statusOptions.map(({ label, value }) => (
                      <Button
                        variant="ghost"
                        key={value}
                        onClick={() => handleStatusPick(value)}
                        className="flex items-center justify-between w-full px-1.5 py-1.5 text-sm text-left hover:bg-muted rounded gap-3 min-w-[140px]"
                      >
                        <span>{label}</span>
                        {(event.status ?? 'confirmed') === value && <Check className="h-3.5 w-3.5 text-primary" />}
                      </Button>
                    ))}
                  </PopoverContent>
                </Popover>
              </div>

              {/* Location — inline text editor. Emptying it sends null: an
                  omitted field would leave the stored location untouched. */}
              <EventInlineTextField
                icon={MapPin}
                label={t.eventPreview.fieldLocation}
                value={event.location ?? ''}
                placeholder={t.eventPreview.setLocation}
                onSave={(next) => patchEvent({ location: next || null })}
              />

              {/* Meeting — empty-state click auto-generates a WeldMeet link
                  and saves it to the event. When filled, the value renders as
                  a clickable link that opens in a new tab. */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <WeldMeetIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldMeeting}</span>
                </div>
                <div className="h-8 text-sm inline-flex items-center self-start group/field min-w-0">
                  {event.meetingUrl ? (
                    <a
                      href={event.meetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline truncate px-1.5 -mx-1.5 rounded ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 h-[22px] inline-flex items-center transition-shadow max-w-full"
                    >
                      {event.meetingUrl}
                    </a>
                  ) : isModuleOffered('meet') && (
                    // Edition flags (4.F3): generating a WeldMeet link needs the meet module.
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={isCreatingMeeting || !event.id}
                      onClick={handleGenerateMeeting}
                      className="px-0 has-[>svg]:px-0 text-muted-foreground group-hover/field:underline disabled:opacity-50 disabled:cursor-wait inline-flex items-center gap-1.5 hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
                    >
                      {isCreatingMeeting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {isCreatingMeeting ? t.eventPreview.generatingLink : t.eventPreview.generateWeldMeet}
                    </Button>
                  )}
                </div>
              </div>

              {/* Attendees — popover with the same GuestSearchInput as the
                  quick-create card. Add via search; remove with the X chip. */}
              <EventAttendeesField
                attendees={event.attendees ?? []}
                // Adding: sendNotification makes calendar-api mail an invite to
                // each newly added attendee (members, contacts and invited
                // addresses alike). Removing asks first whether to let them know.
                // [] clears the list: an omitted field would leave it untouched.
                onChange={(next) => {
                  const current = event.attendees ?? [];
                  const kept = new Set(next.map((a) => a.email.toLowerCase()));
                  const removed = current.filter((a) => !kept.has(a.email.toLowerCase()));
                  if (removed.length === 0) {
                    saveAttendees(next, true);
                    return;
                  }
                  setGuestToRemove({ name: removed.map((a) => a.name || a.email).join(', '), next });
                }}
              />

              {/* Created */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 w-32 flex-shrink-0">
                  <Clock className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{t.eventPreview.fieldCreated}</span>
                </div>
                <div className="flex-1 h-8 text-sm rounded-md px-2 -mx-2 flex items-center">
                  <span className={event.createdAt ? 'tabular-nums' : 'text-muted-foreground'}>
                    {event.createdAt ? formatLocalized(new Date(event.createdAt), 'MMM d, yyyy') : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );

  return createPortal(panel, panelSlot);
}

// ============================================================================
// EventInlineTextField — single-row text field used in the EventDetailPanel
// for fields like Location and Meeting URL. Click to enter edit mode (input
// appears in place), Enter or blur commits, Escape cancels. Mirrors the same
// optimistic-edit pattern used by the title/description fields above.
// ============================================================================

function EventInlineTextField({
  icon: Icon,
  label,
  value,
  placeholder,
  renderDisplay,
  onSave,
}: Readonly<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  placeholder: string;
  renderDisplay?: (value: string) => React.ReactNode;
  onSave: (next: string) => void;
}>) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync from prop only when the prop itself changes — flipping edit mode off
  // shouldn't blow away the optimistic value before the mutation lands.
  const isEditingRef = useRef(isEditing);
  useEffect(() => { isEditingRef.current = isEditing; }, [isEditing]);
  useEffect(() => {
    if (isEditingRef.current) return;
    setDraft(value);
  }, [value]);

  // Focus + select on entering edit mode (sync, so the user's first click
  // lands the caret).
  useLayoutEffect(() => {
    if (!isEditing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [isEditing]);

  const handleSave = () => {
    const next = draft.trim();
    setIsEditing(false);
    if (next === value) {
      setDraft(value);
      return;
    }
    setDraft(next);
    onSave(next);
  };

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 w-32 flex-shrink-0">
        <Icon className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{label}</span>
      </div>
      {isEditing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleSave}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              setDraft(value);
              setIsEditing(false);
            }
          }}
          placeholder={placeholder}
          className="flex-1 h-8 text-sm rounded-md border border-gray-400 dark:border-gray-500 bg-transparent px-2 -mx-2 outline-none focus:outline-none"
        />
      ) : (
        <Button
          variant="ghost"
          type="button"
          onClick={() => setIsEditing(true)}
          className="h-8 px-0 text-sm inline-flex items-center justify-start self-start group/field min-w-0 text-left flex-1 hover:bg-transparent dark:hover:bg-transparent"
        >
          {value ? (
            <span className="px-1.5 -mx-1.5 rounded ring-1 ring-transparent group-hover/field:ring-gray-300 dark:group-hover/field:ring-gray-600 h-[22px] inline-flex items-center transition-shadow truncate max-w-full">
              {renderDisplay ? renderDisplay(value) : value}
            </span>
          ) : (
            <span className="text-muted-foreground group-hover/field:underline">{placeholder}</span>
          )}
        </Button>
      )}
    </div>
  );
}

// ============================================================================
// EventAttendeesField — Attendees row in the EventDetailPanel. Mirrors the
// Assignees field in TaskDetailContent: vertical stack of avatar+name rows
// each with a hover X, a trailing + button on group-hover, and a Command
// picker inside a Popover with avatar+name+check rows. No separate dialog.
// ============================================================================

const ATTENDEE_AVATAR_PALETTE = [
  '#0d9488', '#16a34a', '#2563eb', '#7c3aed', '#db2777',
  '#dc2626', '#ea580c', '#ca8a04', '#0891b2', '#4f46e5',
];

function attendeeFallbackColor(seed: string): string {
  let hash = 0;
  // Math.imul(n, 1) is ToInt32(n): keeps the hash wrapped to 32 bits.
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash * 31 + seed.codePointAt(i)!, 1);
  return ATTENDEE_AVATAR_PALETTE[Math.abs(hash) % ATTENDEE_AVATAR_PALETTE.length]!;
}

function AttendeeAvatar({
  email,
  name,
  avatar,
  className,
}: Readonly<{
  email: string;
  name?: string;
  avatar?: string;
  className?: string;
}>) {
  const seed = email || name || '?';
  const bg = attendeeFallbackColor(seed);
  return (
    <MemberAvatar
      name={name}
      email={email}
      picture={avatar}
      className={cn('h-5 w-5', className)}
      fallbackClassName="text-[10px] text-white font-medium"
      fallbackStyle={{ backgroundColor: bg }}
    />
  );
}

/** Minimal shape this field reads off `/team-members` rows (the query itself is untyped). */
interface WorkspaceMemberLite {
  id: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  picture?: string;
}

function EventAttendeesField({
  attendees,
  onChange,
}: Readonly<{
  attendees: { email: string; name?: string; status?: string; role?: string }[];
  onChange: (next: { email: string; name?: string }[]) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const sweep = getTranslations('sweep').entities;
  const [createQuery, setCreateQuery] = useState<string | null>(null);
  const { data: peopleData } = usePeople({ limit: 50 });
  const { data: membersData } = useWorkspaceMembers(1, 50);
  const contacts = useMemo(() => (peopleData?.data || []) as Person[], [peopleData]);
  const members = useMemo<WorkspaceMemberLite[]>(
    () =>
      (membersData?.data || []).map((m) => ({
        id: m.id ?? m.userId,
        name: m.name ?? undefined,
        email: m.email ?? undefined,
        picture: m.picture ?? undefined,
      })),
    [membersData],
  );

  // Unified list of pickable people: workspace members first, then contacts.
  // Dedupe by lower-cased email — when the same person is both a member and a
  // contact, two CommandItems with the same `value` confuse cmdk's filter and
  // make clicks misfire.
  const options = useMemo(() => {
    const seen = new Set<string>();
    const items: (RecordPickerOption & { email: string })[] = [];
    for (const m of members) {
      const name = m.name || [m.firstName, m.lastName].filter(Boolean).join(' ').trim() || m.email || '';
      const email = (m.email || '').toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      items.push({ id: `member-${m.id}`, name: name || m.email || '', email: m.email ?? '', detail: m.email, avatarUrl: m.picture });
    }
    for (const c of contacts) {
      const email = (c.email || '').toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      const name = c.fullName || `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || c.email || '';
      items.push({ id: `contact-${c.id}`, name, email: c.email ?? '', detail: c.email, avatarUrl: c.avatarUrl });
    }
    return items;
  }, [members, contacts]);

  const isSelected = (email: string) =>
    attendees.some((a) => a.email.toLowerCase() === email.toLowerCase());

  const toggle = (email: string, name: string) => {
    if (isSelected(email)) {
      onChange(
        attendees
          .filter((a) => a.email.toLowerCase() !== email.toLowerCase())
          .map((a) => ({ email: a.email, name: a.name })),
      );
    } else {
      onChange([
        ...attendees.map((a) => ({ email: a.email, name: a.name })),
        { email, name },
      ]);
    }
  };

  const removeOne = (email: string) => {
    onChange(
      attendees
        .filter((a) => a.email.toLowerCase() !== email.toLowerCase())
        .map((a) => ({ email: a.email, name: a.name })),
    );
  };

  // A typed email that is not a member / contact / attendee yet can be invited
  // as an external guest: it is saved as a plain `{ email }` attendee, like the
  // quick-create card does, and calendar-api mails it the invite.
  const [query, setQuery] = useState('');
  const inviteEmail = inviteEmailFromQuery(query, [
    ...attendees.map((a) => a.email),
    ...options.map((o) => o.email),
  ]);
  const inviteExternal = (email: string) => {
    onChange([...attendees.map((a) => ({ email: a.email, name: a.name })), { email }]);
    setQuery('');
  };

  const hasAny = attendees.length > 0;

  return (
    <div className="flex items-start gap-3 group/assignees">
      <div className="flex items-center gap-2 w-32 flex-shrink-0 h-8">
        <Users className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t.eventPreview.fieldAttendees}</span>
      </div>
      <div className="flex-1 min-w-0">
        <Popover onOpenChange={(open) => { if (!open) setQuery(''); }}>
          <div
              className={cn(
                'relative text-sm cursor-pointer flex justify-between gap-2 self-start w-full group/field',
                // Single-line empty state: center vertically inside h-8 so it
                // sits on the same baseline as the "Attendees" label.
                // Filled state: top-align so the avatar stack can grow downward.
                hasAny ? 'items-start min-h-8' : 'items-center h-8',
              )}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={hasAny ? t.eventPreview.addAttendee : t.eventPreview.addAttendees}
                  className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </PopoverTrigger>
              {hasAny ? (
                <>
                  <div className="flex flex-col gap-1 min-w-0">
                    {attendees.map((a) => (
                      <div
                        key={a.email}
                        className="flex items-center gap-2 pl-0.5 pr-1.5 py-0.5 -ml-0.5 rounded-[6px] group/assignee"
                      >
                        <AttendeeAvatar email={a.email} name={a.name} className="pointer-events-none" />
                        <span className="text-sm text-gray-600 dark:text-muted-foreground truncate max-w-[150px]">
                          {a.name || a.email}
                        </span>
                        <Button
                          variant="ghost"
                          aria-label={t.eventPreview.removeAttendee.replace('{name}', a.name || a.email)}
                          title={t.eventPreview.removeAttendee.replace('{name}', a.name || a.email)}
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            removeOne(a.email);
                          }}
                          className="relative z-[1] inline-flex items-center justify-center h-6 w-6 -ml-1 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground opacity-0 group-hover/field:opacity-100 focus-visible:opacity-100 transition-[opacity,color,background-color]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <span
                    className="inline-flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-[opacity,color,background-color] flex-shrink-0 opacity-0 group-hover/field:opacity-100"
                    aria-label={t.eventPreview.addAttendee}
                  >
                    <Plus className="h-4 w-4" />
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground group-hover/field:underline">{t.eventPreview.addAttendees}</span>
              )}
            </div>
          <PopoverContent className="w-64 p-0" align="start">
            <Command>
              <CommandInput
                placeholder={t.eventPreview.searchAttendees}
                value={query}
                onValueChange={setQuery}
              />
              <CommandList className="max-h-[260px] p-1">
                <CommandEmpty>{t.eventPreview.noPeopleFound}</CommandEmpty>
                {inviteEmail && (
                  <CommandItem
                    value={`invite ${inviteEmail}`}
                    onSelect={() => inviteExternal(inviteEmail)}
                    className="flex items-center gap-2 px-1.5"
                  >
                    <div className="h-5 w-5 flex items-center justify-center shrink-0">
                      <Mail className="h-3.5 w-3.5 text-primary" />
                    </div>
                    <span className="truncate">{t.eventPreview.inviteGuest.replace('{email}', inviteEmail)}</span>
                  </CommandItem>
                )}
                {options.map((o) => (
                  <RecordPickerItem
                    key={o.id}
                    option={o}
                    value={`${o.name} ${o.email}`}
                    onSelect={() => toggle(o.email, o.name)}
                    checked={isSelected(o.email)}
                  />
                ))}
                {/* Edition flags (4.F3): people are WeldCRM's. */}
                {query.trim() && isModuleOffered('crm') && (
                  <RecordPickerCreateItem
                    value={`create person ${query}`}
                    label={sweep.createPersonFromSearch.replace('{name}', query.trim())}
                    onSelect={() => setCreateQuery(query.trim())}
                  />
                )}
                {hasAny && (
                  <>
                    <div className="h-px bg-border my-1" />
                    <CommandItem
                      value="__clear__"
                      onSelect={() => onChange([])}
                      className="px-1.5 text-red-600 data-[selected=true]:text-red-600 data-[selected=true]:bg-red-50 dark:data-[selected=true]:bg-red-950"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="h-5 w-5 flex items-center justify-center shrink-0">
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </div>
                        <span>{t.eventPreview.clearAll}</span>
                      </div>
                    </CommandItem>
                  </>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {createQuery !== null && (
          <QuickAddPersonDialog
            open
            onOpenChange={(next) => {
              if (!next) setCreateQuery(null);
            }}
            initialName={createQuery}
            onCreated={(person) => {
              const email = person.email?.trim();
              if (!email) {
                toast.info(sweep.personCreatedNeedsEmail);
                return;
              }
              if (attendees.some((a) => a.email.toLowerCase() === email.toLowerCase())) {
                setQuery('');
                return;
              }
              onChange([
                ...attendees.map((a) => ({ email: a.email, name: a.name })),
                { email, name: person.displayName || email },
              ]);
              setQuery('');
            }}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Date Picker Field (shadcn Calendar popover)
// ============================================================================

function formatDateDisplay(date: Date | undefined) {
  if (!date) return '';
  return date.toLocaleDateString(getIntlLocale(getLocale()), {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  });
}

function DatePickerField({
  value,
  onChange,
}: Readonly<{
  value: Date;
  onChange: (date: Date) => void;
}>) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<Date | undefined>(value);

  useEffect(() => {
    setMonth(value);
  }, [value]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          type="button"
          className="h-[34px] flex-1 text-sm font-normal text-left rounded-md border border-input bg-background px-2.5 hover:bg-accent/50 transition-colors focus:outline-none focus:ring-1 focus:ring-ring"
        >
          {formatDateDisplay(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-auto overflow-hidden p-0 z-[80]"
        align="start"
        sideOffset={4}
      >
        <Calendar
          mode="single"
          weekStartsOn={WEEK_STARTS_ON}
          selected={value}
          month={month}
          onMonthChange={setMonth}
          onSelect={(date) => {
            if (date) onChange(date);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

// ============================================================================
// Inline Select Row (Popover-based select for quick-create card)
// ============================================================================

/**
 * The inline-row dropdowns' backdrop is pointer-only: Escape is the keyboard way to
 * dismiss. Captured on window so it closes just the dropdown, not the card it sits in.
 */
function useCloseOnEscape(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setOpen]);
}

/**
 * Shared state for the inline-row dropdowns: open flag, the row element ref and the
 * fixed position just below the row. `toggle` re-measures the row on every open/close.
 */
function useRowDropdown() {
  const [open, setOpen] = useState(false);
  const rowRef = React.useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const toggle = () => {
    if (rowRef.current) {
      const rect = rowRef.current.getBoundingClientRect();
      setPos({ top: rect.bottom + 4, left: rect.left + 44 });
    }
    setOpen(!open);
  };

  useCloseOnEscape(open, setOpen);

  return { open, setOpen, rowRef, pos, toggle };
}

function InlineSelectRow({
  icon,
  value,
  displayValue,
  options,
  onChange,
}: Readonly<{
  icon: React.ReactNode;
  value: string;
  displayValue: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}>) {
  const { open, setOpen, rowRef, pos, toggle: handleClick } = useRowDropdown();

  return (
    <>
      <button
        ref={rowRef}
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={handleClick}
      >
        {icon}
        <span className="text-sm text-foreground h-7 flex items-center">{displayValue}</span>
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-[79]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[80] w-[160px] p-1 bg-popover border rounded-md shadow-md animate-in fade-in-0 zoom-in-95 slide-in-from-top-2 duration-150"
            style={{ top: pos.top, left: pos.left }}
          >
            {options.map((opt) => (
              <Button
                variant="ghost"
                key={opt.value}
                className={cn(
                  'w-full text-left text-sm px-3 py-1.5 rounded-md transition-colors',
                  value === opt.value ? 'bg-accent font-medium' : 'hover:bg-accent/50',
                )}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// ============================================================================
// Inline Date/Time Row (fixed dropdown with calendar + time input)
// ============================================================================

/** "HH:mm" in the user's clock format ("09:00" or "9:00 AM"); unparseable input is shown as is. */
function formatDueTime(time: string, timeFormat: TimeFormat): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  return formatClock(new Date(1970, 0, 1, Number(match[1]), Number(match[2])), timeFormat);
}

function InlineDateTimeRow({
  icon,
  date,
  time,
  onDateChange,
  onTimeChange,
  onSubmit,
  placeholder,
}: Readonly<{
  icon: React.ReactNode;
  date?: Date;
  time: string;
  onDateChange: (d: Date) => void;
  onTimeChange: (t: string) => void;
  /** Enter in the time input saves the surrounding form. */
  onSubmit: () => void;
  placeholder: string;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<Date | undefined>(date || new Date());
  const rowRef = React.useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (date) setMonth(date);
  }, [date]);

  useCloseOnEscape(open, setOpen);

  const handleClick = () => {
    if (rowRef.current) {
      const rect = rowRef.current.getBoundingClientRect();
      let top = rect.bottom + 4;
      let left = rect.left + 44;
      // Keep within viewport
      if (top + 340 > window.innerHeight) top = rect.top - 344;
      if (left + 280 > window.innerWidth) left = window.innerWidth - 290;
      setPos({ top, left });
    }
    setOpen(!open);
  };

  return (
    <>
      <button
        ref={rowRef}
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={handleClick}
      >
        {icon}
        <span className="text-sm text-foreground h-7 flex items-center">
          {date ? formatLocalized(date, 'EEEE, MMM d') : placeholder}
          {time && <span className="text-muted-foreground ml-1">· {formatDueTime(time, timeFormat)}</span>}
        </span>
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-[79]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[80] bg-popover border rounded-md shadow-md animate-in fade-in-0 zoom-in-95 slide-in-from-top-2 duration-150 overflow-hidden"
            style={{ top: pos.top, left: pos.left }}
          >
            <Calendar
              mode="single"
              weekStartsOn={WEEK_STARTS_ON}
              selected={date}
              month={month}
              onMonthChange={setMonth}
              onSelect={(d) => {
                if (d) onDateChange(d);
              }}
            />
            <div className="border-t px-3 py-2.5 flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <input
                type="time"
                value={time}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey) return;
                  e.preventDefault();
                  onSubmit();
                }}
                onChange={(e) => onTimeChange(e.target.value)}
                className="text-sm bg-transparent focus:outline-none flex-1"
                placeholder={t.misc.addTime}
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}

// ============================================================================
// Calendar Select Row (pick which calendar to save to)
// ============================================================================

function CalendarSelectRow({
  calendars,
  selectedId,
  onChange,
}: Readonly<{
  calendars: UserCalendar[];
  selectedId?: string;
  onChange: (id: string) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const { open, setOpen, rowRef, pos, toggle: handleClick } = useRowDropdown();
  const selected = calendars.find((c) => c.id === selectedId) || calendars[0];

  return (
    // Single wrapper so the open dropdown's fixed overlay/popover don't become
    // extra `divide-y` siblings in the parent card (which would draw a stray
    // divider line under this row while the menu is open).
    <div>
      <button
        ref={rowRef}
        type="button"
        className="flex w-full items-center gap-3 px-4 py-[10px] text-left cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={handleClick}
      >
        {/* As wide as the icons of the other rows, so the names line up. */}
        <span className="flex w-4 shrink-0 justify-center">
          <span className="h-3 w-3 rounded-[4px]" style={{ backgroundColor: selected?.color || '#3b82f6' }} />
        </span>
        <div className="h-7 flex items-center gap-2">
          <span className="text-sm">{selected?.name || t.misc.defaultCalendar}</span>
        </div>
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-[79]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[80] w-[200px] p-1 bg-popover border rounded-md shadow-md animate-in fade-in-0 zoom-in-95 slide-in-from-top-2 duration-150"
            style={{ top: pos.top, left: pos.left }}
          >
            {calendars.map((cal) => (
              <Button
                variant="ghost"
                key={cal.id}
                className={cn(
                  'w-full text-left text-sm px-3 py-1.5 rounded-md transition-colors flex items-center gap-2',
                  selectedId === cal.id ? 'bg-accent font-medium' : 'hover:bg-accent/50',
                )}
                onClick={() => {
                  onChange(cal.id);
                  setOpen(false);
                }}
              >
                <div className="h-3 w-3 rounded-[4px] shrink-0" style={{ backgroundColor: cal.color || '#3b82f6' }} />
                {cal.name}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 4 Day View
// ============================================================================

function FourDayView({
  currentDate,
  events,
  calendarColorMap,
  onSelectEvent,
  onSelectSlot,
  selectedDate,
  selectedEndDate,
  selectedType,
  selectedColor,
  onEventDrop,
  workingHours,
  onPreviewMouseDown,
  onPreviewResize,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
  onSelectSlot: (start: Date, end: Date, e: React.MouseEvent | MouseEvent, wasDrag?: boolean) => void;
  selectedDate?: Date;
  selectedEndDate?: Date;
  selectedType?: string;
  selectedColor?: string;
  onEventDrop: (event: CalendarEvent, newStart: Date, newEnd: Date) => void;
  workingHours?: WorkingHours | null;
  onPreviewMouseDown?: (e: React.MouseEvent) => void;
  onPreviewResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const days = Array.from({ length: 4 }, (_, i) => addDays(currentDate, i));
  const containerRef = useRef<HTMLDivElement>(null);
  useOpenAtRelevantHour(containerRef, days, workingHours);
  const hourHeight = useFittedHourHeight(containerRef);

  const { handleCellMouseDown, isSlotDragging, slotSelection } = useSlotDrag({
    hourHeight,
    onSelectSlot,
  });

  const { handleResizeStart: handleFourDayResizeStart, resizeState: fourDayResizeState, isResizing: isFourDayResizing, justResizedRef: justFourDayResizedRef } = useEventResize({
    hourHeight,
    onResize: onEventDrop,
  });

  const { handleDragStart: handleEventDragStart, dragState, justDraggedRef } = useEventDrag({
    hourHeight,
    onDrop: onEventDrop,
  });

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <WeekDayHeader days={days} />
      <AllDayRow
        days={days}
        events={events}
        getColor={(e) => getEventColor(e, calendarColorMap)}
        onSelectEvent={onSelectEvent}
        allDayLabel={t.calendarView.allDay}
        autoScheduledLabel={t.viewExtras.autoScheduled}
        previewStart={selectedDate}
        previewEnd={selectedEndDate}
        previewColor={selectedColor}
      />
      <div ref={containerRef} className="flex-1 min-h-0 overflow-y-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        <div className="grid [grid-template-columns:var(--cal-time-label-width,72px)_repeat(4,1fr)] relative" style={{ minHeight: '100%' }}>
          <TimeLabelColumn hourHeight={hourHeight} timeFormat={timeFormat} />
          {days.map((day) => {
            const dayKey = format(day, 'yyyy-MM-dd');
            const today = isToday(day);
            const dayEvents = timedEventsForDay(events, day);
            const placements = layoutDayTimedEvents(dayEvents, hourHeight);
            return (
              <div key={dayKey} data-day-col={dayKey} className={cn('border-r border-border last:border-r-0 relative', today && 'bg-primary/[0.01]')}>
                {HOURS.map((hour) => (
                  <div
                    key={hour}
                    role="presentation"
                    data-calendar-cell
                    className={cn(
                      'border-b border-border cursor-pointer hover:bg-accent/40 transition-colors',
                      !isWorkingHour(day, hour, workingHours) && 'bg-zinc-50/60 dark:bg-zinc-900/30',
                    )}
                    style={{ height: hourHeight }}
                    onMouseDown={(e) => { if (!dragState && !isFourDayResizing) handleCellMouseDown(day, hour, e); }}
                  />
                ))}
                {today && <CurrentTimeIndicator hourHeight={hourHeight} />}
                {dayEvents.map(({ event: evt, segment }, i) => {
                  const isDragging = dragState?.event.id === evt.id;
                  const isEventResizing = fourDayResizeState?.event.id === evt.id;
                  // Only the segment on the event's own start day can be moved
                  // or resized; continuation segments are display-only.
                  const editable = !segment.continuesBefore;
                  return (
                    <TimeSlotEvent
                      key={evt.id || i}
                      event={evt}
                      segment={segment}
                      placement={placements[i]}
                      color={getEventColor(evt, calendarColorMap)}
                      onClick={(e) => { if (!dragState && !isSlotDragging && !isFourDayResizing && !justDraggedRef.current && !justFourDayResizedRef.current) onSelectEvent(evt, e); }}
                      hourHeight={hourHeight}
                      onDragStart={editable ? (e) => handleEventDragStart(evt, e) : undefined}
                      onResizeTopStart={editable ? (e) => handleFourDayResizeStart(evt, 'top', e) : undefined}
                      onResizeBottomStart={editable && !segment.continuesAfter ? (e) => handleFourDayResizeStart(evt, 'bottom', e) : undefined}
                      dimmed={isDragging || isEventResizing}
                    />
                  );
                })}

                {/* Drag ghost */}
                {dragState && dragState.ghostDayKey === dayKey && (
                  <DragGhost
                    event={dragState.event}
                    color={getEventColor(dragState.event, calendarColorMap)}
                    top={dragState.ghostTop}
                    duration={dragState.duration}
                    hourHeight={hourHeight}
                  />
                )}

                {/* Resize ghost */}
                {fourDayResizeState && fourDayResizeState.dayKey === dayKey && (
                  <ResizeGhost
                    event={fourDayResizeState.event}
                    color={getEventColor(fourDayResizeState.event, calendarColorMap)}
                    top={fourDayResizeState.topPx}
                    height={fourDayResizeState.heightPx}
                    start={fourDayResizeState.start}
                    end={fourDayResizeState.end}
                  />
                )}

                {/* Slot-drag selection preview */}
                {slotSelection && slotSelection.dayKey === dayKey && (
                  <SlotDragPreview
                    topPx={slotSelection.topPx}
                    heightPx={slotSelection.heightPx}
                    startTime={slotSelection.startTime}
                    endTime={slotSelection.endTime}
                  />
                )}

                {/* Preview block */}
                {!dragState && !isSlotDragging && !isFourDayResizing && selectedDate && (
                  <TimeSlotPreview
                    day={day}
                    date={selectedDate}
                    endDate={selectedEndDate}
                    type={selectedType}
                    color={selectedColor}
                    hourHeight={hourHeight}
                    onMouseDown={onPreviewMouseDown}
                    onResize={onPreviewResize}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Year View
// ============================================================================

function YearView({
  currentDate,
  events,
  onDateClick,
}: Readonly<{
  currentDate: Date;
  events: CalendarEvent[];
  onDateClick: (date: Date) => void;
}>) {
  const year = currentDate.getFullYear();
  const months = Array.from({ length: 12 }, (_, i) => new Date(year, i, 1));
  // Events per day for the whole year (all-day and multi-day events count on
  // every day they cover), computed once for all twelve months.
  const eventCounts = useMemo(() => countEventsByDay(events), [events]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-6">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 md:gap-x-10 gap-y-6 md:gap-y-8 max-w-6xl mx-auto">
        {months.map((month) => (
          <YearMonth key={month.getMonth()} month={month} eventCounts={eventCounts} onDateClick={onDateClick} />
        ))}
      </div>
    </div>
  );
}

function YearMonth({
  month,
  eventCounts,
  onDateClick,
}: Readonly<{
  month: Date;
  eventCounts: ReadonlyMap<string, number>;
  onDateClick: (date: Date) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const weeks = useMemo(() => buildMonthGrid(month, { minWeeks: 5 }), [month]);
  const weekdayLabels = weekdayInitials();

  return (
    <div>
      <h3 className="text-sm font-semibold mb-2 pl-2.5">{formatLocalized(month, 'MMMM')}</h3>
      <div className="grid grid-cols-7 gap-0">
        {weekdayLabels.map(({ day, initial }) => (
          <div key={day} className="text-[10px] text-muted-foreground text-center py-0.5">{initial}</div>
        ))}
        {weeks.map((week) =>
          week.map((d) => {
            const inMonth = isSameMonth(d, month);
            const today = isToday(d);
            const count = inMonth ? (eventCounts.get(localDayKey(d)) ?? 0) : 0;
            return (
              <Button
                variant="ghost"
                key={d.toISOString()}
                onClick={() => onDateClick(d)}
                aria-label={count > 0
                  ? `${formatLocalized(d, 'EEEE, MMMM d')}, ${plural(count, t.viewExtras.eventCountForms, getLocale())}`
                  : undefined}
                className={cn(
                  'relative text-[12px] font-medium h-8 w-full min-w-0 p-0 flex items-center justify-center transition-colors',
                  !inMonth && 'text-muted-foreground/50',
                  inMonth && !today && 'text-foreground',
                )}
              >
                <span className={cn(
                  'inline-block w-7 h-7 shrink-0 text-center leading-7 tabular-nums rounded-[9px] transition-colors',
                  today && 'text-white font-semibold',
                  !today && inMonth && 'hover:bg-accent',
                )}
                style={today ? { backgroundColor: TODAY_BLUE } : undefined}>
                  {format(d, 'd')}
                </span>
                {count > 0 && (
                  <span
                    data-event-dot
                    aria-hidden
                    className={cn(
                      'absolute bottom-0.5 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full',
                      count > 2 ? 'bg-primary' : 'bg-primary/60',
                    )}
                  />
                )}
              </Button>
            );
          }),
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Schedule View (Google Calendar style list)
// ============================================================================

interface ScheduleItem {
  id: string;
  title: string;
  type: string;
  time: string;
  date: string;
  /** Display label of `type` ("Task" for reminders). */
  typeLabel: string;
  /** "Mon, Oct 5", or "Mon, Oct 5 – Thu, Oct 8" for a multi-day event. */
  dateLabel: string;
  dateGroup: string;
  color: string;
  isToday: boolean;
  allDay: boolean;
  location?: string;
  event: CalendarEvent;
}

function ScheduleView({
  events,
  calendarColorMap,
  onSelectEvent,
}: Readonly<{
  events: CalendarEvent[];
  calendarColorMap: Record<string, string>;
  onSelectEvent: (e: CalendarEvent, mouseEvent?: React.MouseEvent) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const items: ScheduleItem[] = useMemo(() => {
    const typeLabels: Record<string, string> = {
      meeting: t.calendarView.filterTypeMeeting,
      event: t.calendarView.filterTypeEvent,
      // Reminders are the calendar's task items: "Task" everywhere they are labelled.
      reminder: t.scheduleView.filterTypeTask,
      appointment: t.calendarView.filterTypeAppointment,
      call: t.calendarView.filterTypeCall,
      other: t.calendarView.filterTypeOther,
    };
    const now = new Date();
    const sorted = [...events].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    );
    return sorted.map((evt) => {
      const start = new Date(evt.startTime);
      const end = evt.endTime ? new Date(evt.endTime) : null;
      return {
        id: evt.id || `${evt.startTime}-${evt.title}`,
        title: evt.title || t.misc.noTitle,
        type: evt.type,
        typeLabel: evt.sourceType === 'task' ? t.scheduleView.filterTypeTask : (typeLabels[evt.type] ?? evt.type),
        date: format(start, 'yyyy-MM-dd'),
        dateLabel: formatScheduleDateLabel(evt),
        dateGroup: getDateGroup(start, now),
        time: formatScheduleTime(start, end, evt.allDay ? t.calendarView.allDay : null, timeFormat),
        color: getEventColor(evt, calendarColorMap),
        isToday: isToday(start),
        allDay: evt.allDay || false,
        location: evt.location,
        event: evt,
      };
    });
  }, [events, calendarColorMap, timeFormat, t.calendarView, t.scheduleView.filterTypeTask, t.misc.noTitle]);

  const headerColumns: HeaderColumn[] = [
    { id: 'color', header: '', width: 'w-[24px] shrink-0' },
    { id: 'date', header: t.scheduleView.colDate, width: 'w-[150px] shrink-0' },
    { id: 'time', header: t.scheduleView.colTime, width: 'w-[150px] shrink-0' },
    { id: 'title', header: t.scheduleView.colTitle, width: 'flex-1 min-w-0' },
    { id: 'type', header: t.scheduleView.colType, width: 'w-[100px] shrink-0' },
    { id: 'location', header: t.scheduleView.colLocation, width: 'w-[140px] shrink-0' },
  ];

  const filterConfigs: FilterConfig[] = [
    {
      field: 'type',
      label: t.calendarView.filterType,
      options: [
        { value: 'meeting', label: t.calendarView.filterTypeMeeting },
        { value: 'event', label: t.calendarView.filterTypeEvent },
        { value: 'reminder', label: t.scheduleView.filterTypeTask },
        { value: 'appointment', label: t.calendarView.filterTypeAppointment },
        { value: 'call', label: t.calendarView.filterTypeCall },
        { value: 'other', label: t.calendarView.filterTypeOther },
      ],
    },
    {
      field: 'allDay',
      label: t.calendarView.filterAllDay,
      options: [
        { value: 'true', label: t.calendarView.filterAllDayYes },
        { value: 'false', label: t.calendarView.filterAllDayNo },
      ],
    },
  ];

  const groupConfigs: GroupConfig<ScheduleItem>[] = useMemo(() => {
    const today = new Date();
    const yesterday = addDays(today, -1);
    const tomorrow = addDays(today, 1);
    return [
      { id: 'earlier', label: t.scheduleView.groupEarlier, sortOrder: 0, filter: (i: ScheduleItem) => i.dateGroup === 'earlier' },
      { id: 'yesterday', label: `${t.scheduleView.groupYesterday} · ${formatLocalized(yesterday, 'EEEE, MMMM d')}`, sortOrder: 1, filter: (i: ScheduleItem) => i.dateGroup === 'yesterday' },
      { id: 'today', label: `${t.scheduleView.groupToday} · ${formatLocalized(today, 'EEEE, MMMM d')}`, sortOrder: 2, filter: (i: ScheduleItem) => i.dateGroup === 'today' },
      { id: 'tomorrow', label: `${t.scheduleView.groupTomorrow} · ${formatLocalized(tomorrow, 'EEEE, MMMM d')}`, sortOrder: 3, filter: (i: ScheduleItem) => i.dateGroup === 'tomorrow' },
      { id: 'this_week', label: t.scheduleView.groupThisWeek, sortOrder: 4, filter: (i: ScheduleItem) => i.dateGroup === 'this_week' },
      { id: 'next_week', label: t.scheduleView.groupNextWeek, sortOrder: 5, filter: (i: ScheduleItem) => i.dateGroup === 'next_week' },
      { id: 'this_month', label: formatLocalized(today, 'MMMM'), sortOrder: 6, filter: (i: ScheduleItem) => i.dateGroup === 'this_month' },
      { id: 'later', label: t.scheduleView.groupLater, sortOrder: 7, filter: (i: ScheduleItem) => i.dateGroup === 'later' },
    ];
  }, [t.scheduleView.groupEarlier, t.scheduleView.groupYesterday, t.scheduleView.groupToday, t.scheduleView.groupTomorrow, t.scheduleView.groupThisWeek, t.scheduleView.groupNextWeek, t.scheduleView.groupLater]);

  const renderRow = useCallback((item: ScheduleItem) => {
    const statusKind = eventStatusKind(item.event);
    const statusLabel =
      statusKind === 'cancelled'
        ? t.calendarView.filterStatusCancelled
        : statusKind === 'tentative'
          ? t.calendarView.filterStatusTentative
          : null;

    return (
      <button
        key={item.id}
        type="button"
        data-status={statusLabel ? statusKind : undefined}
        className={cn(
          "flex w-full text-left items-center gap-2 md:gap-4 px-2 md:px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 cursor-pointer border-b border-gray-200/70 dark:border-border group outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          statusRowClass(statusKind),
        )}
        onClick={(e) => onSelectEvent(item.event, e)}
      >
        {/* Color dot (hollow for a tentative event) */}
        <div className="w-[16px] md:w-[24px] shrink-0 flex justify-center">
          <div className="h-2 w-2 rounded-full" style={statusDotStyle(statusKind, item.color)} />
        </div>

        {/* Date — own column on desktop; stacked above the time on mobile. A
            multi-day range may wrap onto a second line. */}
        <div className="hidden md:block w-[150px] shrink-0">
          <span className="text-sm text-muted-foreground">{item.dateLabel}</span>
        </div>

        {/* Time */}
        <div className="w-[110px] md:w-[150px] shrink-0">
          <span className="md:hidden text-xs font-medium text-foreground block">{item.dateLabel}</span>
          <span className="text-xs md:text-sm text-muted-foreground whitespace-nowrap">{item.time}</span>
        </div>

        {/* Title */}
        <div className="flex-1 min-w-0">
          <span className="flex items-baseline gap-2 min-w-0">
            <span className={cn("text-sm font-medium truncate block", statusTitleClass(statusKind))}>{item.title}</span>
            {statusLabel ? (
              <span className="shrink-0 text-xs text-muted-foreground">{statusLabel}</span>
            ) : null}
          </span>
          {/* On mobile, show type + location inline under the title since the
             dedicated columns are hidden. */}
          <span className="md:hidden text-xs text-muted-foreground truncate block">
            {[item.typeLabel, item.location].filter(Boolean).join(' · ')}
          </span>
        </div>

        {/* Type — hidden on mobile (shown inline under title above) */}
        <div className="hidden md:block w-[100px] shrink-0">
          <span className="text-xs text-muted-foreground">{item.typeLabel}</span>
        </div>

        {/* Location — hidden on mobile (shown inline under title above) */}
        <div className="hidden md:block w-[140px] shrink-0">
          {item.location ? (
            <span className="text-sm text-muted-foreground truncate block">{item.location}</span>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )}
        </div>

        {/* The list's header ends in an empty actions column. */}
        <div className="hidden md:block w-[40px] shrink-0" />
      </button>
    );
  }, [onSelectEvent, t.calendarView.filterStatusCancelled, t.calendarView.filterStatusTentative]);

  return (
    <div className="flex-1 min-h-0 overflow-auto">
      <EntityList<ScheduleItem>
        items={items}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={filterConfigs}
        groups={groupConfigs}
        maxFilters={3}
        renderRow={renderRow}
        searchPlaceholder={t.calendarView.searchPlaceholder}
        searchFields={['title', 'type', 'typeLabel', 'location', 'time', 'dateLabel']}
        hideTopBar
        emptyState={{
          title: t.scheduleView.noUpcomingEvents,
          description: t.scheduleView.noUpcomingEventsDesc,
        }}
        noResultsState={{
          title: t.scheduleView.noEventsFound,
          description: t.scheduleView.noEventsFoundDesc,
        }}
      />
    </div>
  );
}

// ============================================================================
// Time Slot Preview (colored block on time grid when creating)
// ============================================================================

function TimeSlotPreview({
  day,
  date,
  endDate,
  type,
  color: colorOverride,
  hourHeight,
  onMouseDown,
  onResize,
}: Readonly<{
  /** The day of the column this is drawn in; the part of the slot on that day shows. */
  day: Date;
  date: Date;
  endDate?: Date;
  type?: string;
  /** Explicit color (e.g. resolved calendar color). Takes precedence over the
      type-derived color so the preview matches the saved event's color and
      doesn't flicker on save. */
  color?: string;
  hourHeight: number;
  onMouseDown?: (e: React.MouseEvent) => void;
  onResize?: (edge: 'top' | 'bottom', e: React.MouseEvent) => void;
}>) {
  const t = getTranslations('weldcalendar');
  const timeFormat = useTimeFormat();
  const typedTitle = useQuickCreatePreviewTitle().trim();
  const color = colorOverride || (type ? (EVENT_TYPE_COLORS[type] || '#3b82f6') : '#3b82f6');
  const allDay = useQuickCreatePreviewRange()?.allDay ?? false;
  const slot = { startTime: date, endTime: endDate, allDay };
  // An all-day or longer slot is drawn in the all-day row instead.
  const segment = isAllDayRowEvent(slot) ? null : timedSegmentForDay(slot, day);
  if (!segment) return null;
  // Dragged and resized by its start day; the part after midnight is display-only.
  const editable = !segment.continuesBefore;
  const topPx = (segment.start.getHours() + segment.start.getMinutes() / 60) * hourHeight;
  const heightPx = (Math.max(blockClockMinutes(segment), 15) / 60) * hourHeight;

  return (
    <div
      role="presentation"
      onMouseDown={editable ? onMouseDown : (e) => e.stopPropagation()}
      className={cn(
        'absolute left-[3px] right-[3px] rounded-[6px] px-2.5 py-1.5 text-[12px] leading-tight overflow-hidden z-[2] animate-in fade-in-50',
        editable && 'cursor-grab active:cursor-grabbing',
      )}
      style={{
        // Only the fill is see-through: the title and time stay readable.
        backgroundColor: `color-mix(in srgb, ${color} 70%, var(--background))`,
        color: eventTextColor(color),
        top: `${topPx}px`,
        height: `${heightPx}px`,
      }}
    >
      {onResize && editable && (
        <div
          role="presentation"
          onMouseDown={(e) => onResize('top', e)}
          className="absolute top-0 left-0 right-0 h-2 cursor-ns-resize z-[3]"
        />
      )}
      <span className="font-semibold block truncate">{typedTitle || t.misc.noTitle}</span>
      <span className="text-[12px] block mt-[3px]">
        {formatBlockTimeRange(date, endDate ?? null, timeFormat)}
      </span>
      {onResize && editable && !segment.continuesAfter && (
        <div
          role="presentation"
          onMouseDown={(e) => onResize('bottom', e)}
          className="absolute bottom-0 left-0 right-0 h-2 cursor-ns-resize z-[3]"
        />
      )}
    </div>
  );
}

function SlotDragPreview({
  topPx,
  heightPx,
  startTime,
  endTime,
}: Readonly<{
  topPx: number;
  heightPx: number;
  startTime: Date;
  endTime: Date;
}>) {
  const timeFormat = useTimeFormat();
  return (
    <div
      className="absolute left-[3px] right-[3px] rounded-[6px] px-2.5 py-1.5 text-primary text-[11px] leading-tight overflow-hidden z-[1] pointer-events-none bg-primary/15 border border-primary/40"
      style={{
        top: `${topPx}px`,
        height: `${heightPx}px`,
      }}
    >
      <span className="font-semibold block">
        {formatBlockTimeRange(startTime, endTime, timeFormat)}
      </span>
    </div>
  );
}
