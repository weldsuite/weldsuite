import { expect, it } from 'vitest';
import { formatBucket } from './format';

it('names the day of an hour, so the hours of several days differ', () => {
  const first = formatBucket('2026-05-01T09:00', 'hour', 'en');
  expect(first).toContain('May 1');
  expect(first).toContain('09');
  expect(formatBucket('2026-05-02T09:00', 'hour', 'en')).not.toBe(first);
});

it('keeps days and months as they were', () => {
  expect(formatBucket('2026-05-01', 'day', 'en')).toBe('May 1');
  expect(formatBucket('2026-05-01', 'month', 'en')).toBe('May 2026');
});
