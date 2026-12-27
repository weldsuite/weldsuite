import { addDays } from 'date-fns';

/** After how many days without a reply a reminder can be asked for. */
export const FOLLOW_UP_DAYS = [1, 2, 3, 5, 7, 14, 30] as const;

/** When a reminder comes: that many days after the mail goes out (now, or when it is scheduled). */
export function followUpAt(days: number, sentAt: Date | null = null, now: Date = new Date()): Date {
  return addDays(sentAt && sentAt > now ? sentAt : now, days);
}

/** `one` for a single day, else `many` with its `{n}` filled in. */
export function daysText(days: number, one: string, many: string): string {
  return days === 1 ? one : many.replace('{n}', String(days));
}
