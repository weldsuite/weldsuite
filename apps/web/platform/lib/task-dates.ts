import { getBrowserTimezone, instantToZonedWallClock, zonedWallClockToInstant } from './timezones';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reads and writes the dates of tasks, projects and milestones. The API stores
 * them as moments, but a due date is a day: everyone in the workspace should see
 * the same one. So the day is taken in the workspace's time zone, which is also
 * where the server cuts "overdue", "today" and "this week"
 * (`rust/crates/flow-domain/src/day_bounds.rs`).
 *
 * `read` gives a `Date` whose local day (and time) is the one in the workspace,
 * for the calendars and date formatters, which all work in local time. `write`
 * turns such a date back into the moment to store. Never send a date from
 * `read` with `toISOString()`.
 */
export interface TaskDates {
  /** The IANA zone the days are in. */
  zone: string;
  read(stored: string | null | undefined): Date | undefined;
  /** A moment that is certainly not a plain day, such as a calendar slot, as `read` would give it. */
  fromMoment(moment: Date): Date;
  write(date: Date): string;
  /** No date stays what it was: `undefined` leaves the field out, `null` clears it. */
  write<T extends null | undefined>(date: Date | T): string | T;
  /** Now, as `read` would give it: to compare with dates from `read`. */
  now(): Date;
}

/** `zone` empty: the viewer's own, for a workspace without a time zone. */
export function createTaskDates(zone?: string | null): TaskDates {
  const viewer = getBrowserTimezone();
  const target = zone || viewer;
  const shift = (moment: Date): Date => {
    if (target === viewer) return moment;
    const wallClock = instantToZonedWallClock(moment, target);
    if (!wallClock) return moment;
    const date = new Date(wallClock);
    date.setSeconds(moment.getUTCSeconds(), moment.getUTCMilliseconds());
    return date;
  };
  // `read` takes midnight UTC for a plain day. A time of day that falls exactly
  // on it (16:00 in Los Angeles) is stored a millisecond later, to stay a time.
  const stamp = (moment: Date, date: Date): string => {
    const isDay = date.getTime() === new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const clashes = !isDay && moment.getTime() % DAY_MS === 0;
    return new Date(moment.getTime() + (clashes ? 1 : 0)).toISOString();
  };
  return {
    zone: target,
    fromMoment: shift,
    read(stored) {
      if (!stored) return undefined;
      const moment = new Date(stored);
      if (Number.isNaN(moment.getTime())) return undefined;
      // Midnight UTC is a day sent without a time (the phone apps, the API),
      // whatever the zone. The phone apps read it the same way.
      if (moment.getTime() % DAY_MS === 0) {
        return new Date(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate());
      }
      return shift(moment);
    },
    write<T extends null | undefined>(date: Date | T): string | T {
      if (!date) return date;
      if (target === viewer) return stamp(date, date);
      const pad = (value: number) => String(value).padStart(2, '0');
      const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
      const moment = zonedWallClockToInstant(
        `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
        target,
      );
      if (!moment) return date.toISOString();
      return stamp(new Date(moment.getTime() + date.getMilliseconds()), date);
    },
    now: () => shift(new Date()),
  };
}

/** The viewer's own days, until the workspace's time zone is known. */
export const viewerTaskDates: TaskDates = createTaskDates();
