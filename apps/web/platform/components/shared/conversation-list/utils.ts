import {
  isToday,
  isYesterday,
  isThisYear,
  startOfWeek,
  differenceInCalendarWeeks,
} from 'date-fns';
import { getLocale, getTranslations } from '@/lib/i18n';
import { formatLocalized, formatMediumDateNow, formatShortDateNow } from '@/lib/i18n/date-locale';
import { plural } from '@/lib/i18n/plural';
import { interpolate } from '@/lib/i18n/provider';

const AVATAR_COLORS = [
  '#4F46E5', '#7C3AED', '#EC4899', '#EF4444', '#F97316',
  '#EAB308', '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
];

const LABEL_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16',
  '#22C55E', '#10B981', '#14B8A6', '#06B6D4', '#0EA5E9',
  '#3B82F6', '#6366F1', '#8B5CF6', '#A855F7', '#D946EF',
  '#EC4899', '#F43F5E',
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.codePointAt(i)! + ((hash << 5) - hash);
  }
  return Math.abs(hash);
}

export function getAvatarColor(name: string): string {
  return AVATAR_COLORS[hashString(name) % AVATAR_COLORS.length];
}

export function getLabelColor(labelName: string, colorMap?: Record<string, string>): string {
  const mapped = colorMap?.[labelName];
  if (mapped?.startsWith('#')) return mapped;
  return LABEL_COLORS[hashString(labelName) % LABEL_COLORS.length];
}

const WEEK_OPTIONS = { weekStartsOn: 1 } as const;

// Gmail/Outlook-style buckets: Today, Yesterday, weekday names for the rest
// of this week, Last week / N weeks ago, then one bucket per month (with the
// year once it's no longer the current year).
function getDateLabel(date: Date, now: Date = new Date()): string {
  const labels = getTranslations('platformShell').conversationList;
  if (isToday(date)) return labels.today;
  if (isYesterday(date)) return labels.yesterday;
  // Future dates (e.g. scheduled sends) keep a precise day label.
  if (date > now) return formatLocalized(date, 'MMMM d');
  if (date >= startOfWeek(now, WEEK_OPTIONS)) return formatLocalized(date, 'EEEE');

  const weeksAgo = differenceInCalendarWeeks(now, date, WEEK_OPTIONS);
  if (weeksAgo === 1) return labels.lastWeek;
  if (weeksAgo <= 3) return interpolate(plural(weeksAgo, labels.weeksAgo, getLocale()), { count: weeksAgo });

  return isThisYear(date) ? formatLocalized(date, 'MMMM') : formatLocalized(date, 'MMMM yyyy');
}

/** The heading `groupByDate` gives today's items, in the UI language: callers leave it out. */
export function todayDateLabel(): string {
  return getTranslations('platformShell').conversationList.today;
}

// Row timestamp: the time for today's items, the date for anything else
// (with the year once it's no longer the current year).
export function formatListDate(date: Date): string {
  // The time in the UI language's own clock (1:21 AM in English, 01:21 in Dutch), as the reading pane shows it.
  if (isToday(date)) return formatLocalized(date, 'p');
  return isThisYear(date) ? formatShortDateNow(date) : formatMediumDateNow(date);
}

export function groupByDate<T extends { date: Date }>(items: T[]): Record<string, T[]> {
  const groups: Record<string, T[]> = {};
  const now = new Date();

  items.forEach((item) => {
    const label = getDateLabel(new Date(item.date), now);
    if (!groups[label]) {
      groups[label] = [];
    }
    groups[label].push(item);
  });

  return groups;
}

export function formatParticipants(name: string, _messageCount?: number): string {
  return name || 'Unknown';
}

// System labels are stored in UPPERCASE (INBOX, SENT, STARRED, TRASH, SPAM, ARCHIVE, DRAFTS, SNOOZED, SCHEDULED, MUTED)
// Only show custom (user-created) labels in the list UI
export function filterDisplayLabels(labels: string[]): string[] {
  return labels.filter((l) => l !== l.toUpperCase());
}
