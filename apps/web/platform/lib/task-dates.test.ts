import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTaskDates } from './task-dates';

const day = (date: Date | undefined) => date && [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('task dates in an Amsterdam workspace', () => {
  it.each(['America/New_York', 'UTC', 'Europe/Amsterdam', 'Asia/Tokyo'])('are the same day for a viewer in %s', (viewer) => {
    vi.stubEnv('TZ', viewer);
    const dates = createTaskDates('Europe/Amsterdam');
    // 22 December, picked in Amsterdam, and sent as a plain day by a phone app.
    expect(day(dates.read('2026-12-21T23:00:00.000Z'))).toBe('2026-12-22');
    expect(day(dates.read('2026-12-22'))).toBe('2026-12-22');
    expect(dates.write(new Date(2026, 11, 22))).toBe('2026-12-21T23:00:00.000Z');
    // In summer time too.
    expect(dates.write(new Date(2026, 6, 1))).toBe('2026-06-30T22:00:00.000Z');
  });

  it('keep a time of day through a read and a write', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const dates = createTaskDates('Europe/Amsterdam');
    const stored = '2026-12-22T14:30:15.250Z';
    expect(dates.read(stored)?.getHours()).toBe(15);
    expect(dates.write(dates.read(stored)!)).toBe(stored);
  });

  it.each([
    ['America/Los_Angeles', 'America/Los_Angeles', 16],
    ['America/Los_Angeles', 'Europe/Amsterdam', 16],
    ['Europe/Amsterdam', 'America/New_York', 1],
  ])('keep a time that falls on midnight UTC, in %s for a viewer in %s', (zone, viewer, hour) => {
    vi.stubEnv('TZ', viewer);
    const dates = createTaskDates(zone);
    const slot = dates.fromMoment(new Date('2026-12-23T00:00:00.000Z'));
    expect(slot.getHours()).toBe(hour);
    const stored = dates.write(slot);
    expect(stored).toBe('2026-12-23T00:00:00.001Z');
    // Read and saved again, it is still the same time on the same day.
    expect(day(dates.read(stored))).toBe(day(slot));
    expect(dates.read(stored)?.getHours()).toBe(hour);
    expect(dates.write(dates.read(stored)!)).toBe(stored);
  });

  it('take today from the workspace', () => {
    vi.stubEnv('TZ', 'America/New_York');
    vi.useFakeTimers({ now: new Date('2026-12-22T01:00:00Z') });
    expect(day(createTaskDates('Europe/Amsterdam').now())).toBe('2026-12-22');
  });
});

describe('createTaskDates', () => {
  it('uses the viewer time zone for a workspace without one', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const dates = createTaskDates(null);
    expect(dates.zone).toBe('America/New_York');
    expect(dates.write(new Date(2026, 11, 22))).toBe('2026-12-22T05:00:00.000Z');
    // A plain day is still that day west of UTC.
    expect(day(dates.read('2026-12-22T00:00:00.000Z'))).toBe('2026-12-22');
  });

  it('reads nothing from an empty or broken date', () => {
    const dates = createTaskDates('Europe/Amsterdam');
    expect(dates.read(null)).toBeUndefined();
    expect(dates.read('soon')).toBeUndefined();
  });

  it('falls back to the moment itself for an unknown time zone', () => {
    const dates = createTaskDates('Mars/Olympus');
    expect(dates.write(dates.read('2026-12-22T14:30:00.000Z')!)).toBe('2026-12-22T14:30:00.000Z');
  });
});
