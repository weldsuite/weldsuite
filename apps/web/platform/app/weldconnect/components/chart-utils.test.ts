import { describe, expect, it } from 'vitest';
import {
  formatTrendEdge,
  formatTrendLabel,
  formatTrendSpan,
  formatTrendTick,
  mapPeriodToApi,
  parseTrendDate,
  trendSeries,
} from './chart-utils';

describe('mapPeriodToApi', () => {
  it('maps every selector value to its own trends period', () => {
    expect(mapPeriodToApi('today')).toBe('day');
    expect(mapPeriodToApi('weekly')).toBe('week');
    expect(mapPeriodToApi('monthly')).toBe('month');
    expect(mapPeriodToApi('yearly')).toBe('year');
  });
});

describe('parseTrendDate', () => {
  it('keeps a date-only bucket on its own calendar day', () => {
    const date = parseTrendDate('2026-10-01');
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 9, 1]);
  });
});

describe('trend formatting', () => {
  it('shows month names for the yearly view, in the given locale', () => {
    expect(formatTrendTick('2026-03-01', 'year', 'en-US')).toBe('Mar');
    expect(formatTrendTick('2026-03-01', 'year', 'nl-NL')).toBe('mrt');
    expect(formatTrendLabel('2026-03-01', 'year', 'en-US')).toBe('March 2026');
  });

  it('shows day and month for the other views', () => {
    expect(formatTrendTick('2026-10-06', 'week', 'en-US')).toBe('Oct 6');
    expect(formatTrendLabel('2026-10-06', 'week', 'en-US')).toBe('Oct 6, 2026');
  });
});

describe('trendSeries', () => {
  const today = new Date(2026, 11, 20);
  const run = (date: string) => ({ date, total: 2, success: 1, failure: 1 });

  it('fills the days without a run with zero', () => {
    const series = trendSeries([run('2026-12-18')], 'week', today);
    expect(series.map((p) => p.date)).toEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(series.map((p) => p.total)).toEqual([0, 0, 0, 0, 0, 2, 0, 0]);
  });

  it('goes by month for a year', () => {
    const series = trendSeries([], 'year', today);
    expect([series.length, series[0]!.date, series.at(-1)!.date]).toEqual([13, '2025-12-01', '2026-12-01']);
  });

  it('keeps a day the server dated differently', () => {
    expect(trendSeries([run('2026-12-21')], 'day', today).map((p) => p.date)).toEqual(['2026-12-19', '2026-12-20', '2026-12-21']);
  });
});

describe('the ends of the chart', () => {
  it('name the day, or the month with its year', () => {
    expect(formatTrendEdge('2026-12-13', 'week', 'en-US')).toBe('Dec 13');
    expect(formatTrendEdge('2025-12-01', 'year', 'en-US')).toBe('Dec 2025');
    expect(formatTrendSpan('2026-12-13', '2026-12-20', 'week', 'en-US')).toBe('Dec 13 – Dec 20, 2026');
    expect(formatTrendSpan('2025-12-01', '2026-12-01', 'year', 'en-US')).toBe('Dec 2025 – Dec 2026');
  });

  it('leave what is not a date as it is', () => {
    expect([formatTrendEdge('soon', 'year', 'en-US'), formatTrendTick('soon', 'week', 'en-US'), formatTrendLabel('soon', 'week', 'en-US')]).toEqual(['soon', 'soon', 'soon']);
    expect(formatTrendSpan('soon', '2026-12-01', 'week', 'en-US')).toBe('');
  });
});
