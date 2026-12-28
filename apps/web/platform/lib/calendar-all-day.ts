/**
 * All-day events across time zones.
 *
 * An all-day event is a date, but it is stored as two moments: midnight and
 * the last millisecond of the day on the clock of whoever made it, with that
 * clock's zone next to them. Read on another clock those moments fall on two
 * dates. So an event is moved to the reader's clock when it is loaded (the
 * same dates, from the reader's midnight), and its times are moved back to its
 * own clock when they are saved without a new zone.
 */

interface StoredTimes {
  startTime: string | Date;
  endTime?: string | Date | null;
  allDay?: boolean | null;
  timezone?: string | null;
}

/** The wall clock of `moment` in `zone`, as a UTC timestamp of the same digits. Null for an unknown zone. */
function wallClock(moment: Date, zone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(moment);
    const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'), moment.getMilliseconds());
  } catch {
    return null;
  }
}

/** The moment at which the clock of `zone` shows what the reader's own clock shows at `moment`. */
function momentInZone(moment: Date, zone: string): Date {
  const wanted = Date.UTC(
    moment.getFullYear(), moment.getMonth(), moment.getDate(),
    moment.getHours(), moment.getMinutes(), moment.getSeconds(), moment.getMilliseconds(),
  );
  let guess = wanted;
  // The second pass settles a guess on the other side of a change of the clocks.
  for (let pass = 0; pass < 2; pass++) {
    const shown = wallClock(new Date(guess), zone);
    if (shown === null) return moment;
    guess += wanted - shown;
  }
  return new Date(guess);
}

/** The reader's own moment with the wall clock `moment` has in `zone`. */
function momentHere(moment: Date, zone: string): Date {
  const shown = wallClock(moment, zone);
  if (shown === null) return moment;
  const clock = new Date(shown);
  return new Date(
    clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate(),
    clock.getUTCHours(), clock.getUTCMinutes(), clock.getUTCSeconds(), clock.getUTCMilliseconds(),
  );
}

/**
 * The zone an all-day event's dates are in: its own, or UTC for one that came
 * from Google as bare dates. Null when it doesn't start at midnight in either,
 * so there is nothing to go by.
 */
function allDayZone(event: StoredTimes): string | null {
  if (!event.allDay) return null;
  const start = new Date(event.startTime);
  if (Number.isNaN(start.getTime())) return null;
  for (const zone of [event.timezone, 'UTC']) {
    if (!zone) continue;
    const shown = wallClock(start, zone);
    if (shown !== null && shown % (24 * 60 * 60 * 1000) === 0) return zone;
  }
  return null;
}

/** An event as loaded, with an all-day one on the reader's clock. */
export function allDayHere<T extends StoredTimes>(event: T): T {
  const zone = allDayZone(event);
  if (!zone) return event;
  const here = (value: string | Date) => momentHere(new Date(value), zone).toISOString();
  return { ...event, timezone: zone, startTime: here(event.startTime), ...(event.endTime ? { endTime: here(event.endTime) } : {}) };
}

/**
 * New times for an event, moved from the reader's clock to the event's own.
 * `event` is as `allDayHere` gave it; anything but an all-day event keeps the
 * times as they are.
 */
export function timesForSaving<T extends { startTime?: string | Date; endTime?: string | Date | null }>(
  event: StoredTimes | undefined,
  times: T,
): T {
  if (!event?.allDay || !event.timezone) return times;
  // Only an event that starts at the reader's midnight was moved by `allDayHere`.
  const start = new Date(event.startTime);
  if (start.getHours() + start.getMinutes() + start.getSeconds() + start.getMilliseconds() !== 0) return times;
  const zone = event.timezone;
  const there = (value: string | Date) => momentInZone(new Date(value), zone).toISOString();
  return {
    ...times,
    ...(times.startTime ? { startTime: there(times.startTime) } : {}),
    ...(times.endTime ? { endTime: there(times.endTime) } : {}),
  };
}
