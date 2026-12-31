import { describe, expect, it } from 'vitest';
import { NO_REMINDERS, REMINDER_PRESETS, reminderDays, reminderModeOf } from './reminders';

const values = (reminderAfterDays: number | null, reminderEveryDays: number | null, reminderMaxCount: number | null) => ({
  reminderAfterDays,
  reminderEveryDays,
  reminderMaxCount,
});

describe('reminderDays', () => {
  it('counts the first reminder as one of the maximum', () => {
    expect(reminderDays(values(2, 5, 3))).toEqual([2, 7, 12]);
    expect(reminderDays(values(4, 9, 1))).toEqual([4]);
  });

  it('fills in what a request leaves out as the server does', () => {
    expect(reminderDays(values(4, null, null))).toEqual([4, 8, 12]);
  });

  it('gives none without a first reminder, or with a maximum of 0', () => {
    expect(reminderDays(NO_REMINDERS)).toEqual([]);
    expect(reminderDays(values(3, 3, 0))).toEqual([]);
  });
});

describe('reminderModeOf', () => {
  it('knows the ready-made schedules, by the days they send on', () => {
    expect(reminderModeOf(REMINDER_PRESETS.standard)).toBe('standard');
    expect(reminderModeOf(values(3, null, null))).toBe('standard');
    expect(reminderModeOf(REMINDER_PRESETS.daily)).toBe('daily');
    expect(reminderModeOf(REMINDER_PRESETS.weekly)).toBe('weekly');
  });

  it('calls anything else custom, and no reminders off', () => {
    expect(reminderModeOf(values(3, 3, 4))).toBe('custom');
    expect(reminderModeOf(NO_REMINDERS)).toBe('off');
    expect(reminderModeOf(values(3, 3, 0))).toBe('off');
  });
});
