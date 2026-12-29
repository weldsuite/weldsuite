import { afterEach, describe, expect, it } from 'vitest';
import { allDayHere, timesForSaving } from './calendar-all-day';

const ownZone = process.env.TZ;
afterEach(() => {
  process.env.TZ = ownZone;
});

/** 23 December, made in the Netherlands. */
const dutch = {
  allDay: true,
  timezone: 'Europe/Amsterdam',
  startTime: '2026-12-22T23:00:00.000Z',
  endTime: '2026-12-23T22:59:59.999Z',
};

const local = (value: string | Date | null | undefined) => {
  const date = new Date(value as string);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()];
};

describe('all-day events in another time zone', () => {
  it.each(['Europe/London', 'America/New_York', 'Pacific/Auckland', 'Europe/Amsterdam'])('stay on their date in %s', (zone) => {
    process.env.TZ = zone;
    const event = allDayHere(dutch);
    expect(local(event.startTime)).toEqual([2026, 12, 23, 0, 0]);
    expect(local(event.endTime)).toEqual([2026, 12, 23, 23, 59]);
  });

  it('reads the bare dates of a Google event', () => {
    process.env.TZ = 'America/New_York';
    const event = allDayHere({ allDay: true, startTime: '2026-12-23T00:00:00.000Z', endTime: '2026-12-24T00:00:00.000Z' });
    expect(local(event.startTime)).toEqual([2026, 12, 23, 0, 0]);
    expect(local(event.endTime)).toEqual([2026, 12, 24, 0, 0]);
  });

  it('leaves timed events and an unknown zone alone', () => {
    process.env.TZ = 'America/New_York';
    const timed = { ...dutch, allDay: false };
    expect(allDayHere(timed)).toBe(timed);
    const odd = { ...dutch, timezone: 'Nowhere/Land' };
    expect(allDayHere(odd)).toBe(odd);
  });

  it('saves a move on the clock of the event, also across a change of the clocks', () => {
    process.env.TZ = 'America/New_York';
    const event = allDayHere(dutch);
    expect(timesForSaving(event, { startTime: event.startTime, endTime: event.endTime })).toEqual({
      startTime: dutch.startTime,
      endTime: dutch.endTime,
    });
    expect(timesForSaving(event, { startTime: new Date(2026, 6, 1).toISOString() })).toEqual({
      startTime: '2026-06-30T22:00:00.000Z',
    });
    expect(timesForSaving({ ...dutch, allDay: false }, { startTime: dutch.startTime })).toEqual({ startTime: dutch.startTime });
  });
});
