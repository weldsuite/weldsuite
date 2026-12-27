import { describe, expect, it } from 'vitest';
import { daysText, followUpAt } from './follow-up';

const now = new Date('2026-12-10T09:00:00Z');

describe('followUpAt', () => {
  it('counts from now, or from when a scheduled mail goes out', () => {
    expect(followUpAt(3, null, now)).toEqual(new Date('2026-12-13T09:00:00Z'));
    expect(followUpAt(3, new Date('2026-12-15T12:00:00Z'), now)).toEqual(new Date('2026-12-18T12:00:00Z'));
  });

  it('counts from now when the scheduled time has already passed', () => {
    expect(followUpAt(1, new Date('2026-12-09T09:00:00Z'), now)).toEqual(new Date('2026-12-11T09:00:00Z'));
  });
});

it('has its own wording for one day', () => {
  expect(daysText(1, 'After 1 day', 'After {n} days')).toBe('After 1 day');
  expect(daysText(7, 'After 1 day', 'After {n} days')).toBe('After 7 days');
});
