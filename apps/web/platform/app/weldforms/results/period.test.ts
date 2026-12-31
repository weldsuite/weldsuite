import { describe, expect, it } from 'vitest';
import { activityPoints, insightsQuery, parsePeriod, periodQuery } from './period';
import { parseResultsSearch } from './search';

const now = new Date(2026, 2, 15, 10, 30);
const local = (year: number, month: number, date: number) => new Date(year, month, date).toISOString();

describe('periodQuery', () => {
  it('leaves all time open on both sides', () => {
    expect(periodQuery('all_time', now)).toEqual({});
  });

  it('counts today as one of the last days', () => {
    expect(periodQuery('last_7_days', now)).toEqual({ from: local(2026, 2, 9) });
    expect(periodQuery('last_30_days', now)).toEqual({ from: local(2026, 1, 14) });
  });

  it('ends last month right before this one starts', () => {
    const { from, to } = periodQuery('last_month', now);
    expect(from).toBe(local(2026, 1, 1));
    expect(new Date(to!).getTime() + 1).toBe(new Date(2026, 2, 1).getTime());
  });

  it('takes both days of a custom range in full', () => {
    const { from, to } = periodQuery('2026-03-01..2026-03-02', now);
    expect(from).toBe(local(2026, 2, 1));
    expect(new Date(to!).getTime() + 1).toBe(new Date(2026, 2, 3).getTime());
  });
});

describe('insightsQuery', () => {
  it('starts all time at the day the form was made', () => {
    expect(insightsQuery({}, new Date(2026, 0, 5, 16).toISOString(), now)).toEqual({ from: local(2026, 0, 5) });
  });

  it('covers a week at least, so a new form has a line', () => {
    expect(insightsQuery({}, now.toISOString(), now)).toEqual({ from: local(2026, 2, 9) });
  });

  it('leaves a chosen period alone', () => {
    const period = periodQuery('last_7_days', now);
    expect(insightsQuery(period, new Date(2020, 0, 1).toISOString(), now)).toBe(period);
  });
});

describe('the address', () => {
  it('keeps what it knows and drops the rest', () => {
    expect(parseResultsSearch({ range: 'last_7_days', version: 'fve_1', tab: 'responses', other: 1 })).toEqual({ range: 'last_7_days', version: 'fve_1', tab: 'responses' });
    expect(parseResultsSearch({ range: 'forever', version: '', tab: 'insights' })).toEqual({});
    expect(parseResultsSearch({ range: 'all_time' })).toEqual({});
  });

  it('refuses a custom range that is no date', () => {
    expect(parsePeriod('2026-03-01..2026-03-31')).toBe('2026-03-01..2026-03-31');
    expect(parsePeriod('2026-13-45..2026-13-46')).toBe('all_time');
  });
});

describe('activityPoints', () => {
  const days = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), views: 1, starts: 1, completions: 0 }));

  it('keeps days while they can be told apart', () => {
    expect(activityPoints(days(30))).toHaveLength(30);
  });

  it('adds up weeks after that, the newest one full, and loses nothing', () => {
    const points = activityPoints(days(100));
    expect(points).toHaveLength(15);
    expect(points[0]).toMatchObject({ date: '2026-01-01', views: 2 });
    expect(points.at(-1)).toMatchObject({ views: 7 });
    expect(points.reduce((sum, { views }) => sum + views, 0)).toBe(100);
  });
});
