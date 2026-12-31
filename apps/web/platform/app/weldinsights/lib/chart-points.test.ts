import { describe, expect, it } from 'vitest';
import type { AnalyticsMetricResult } from '@weldsuite/app-api-client/schemas/analytics';
import { chartRequest, hasNumbers, insightPoints } from './chart-points';

const count = (value: number | null) => ({ kind: 'count' as const, value });
const options = { locale: 'en', sortOrder: 'desc' as const, rowLabels: {}, otherLabel: 'Other', notSetLabel: 'Not set' };
const breakdown = (dimension: string, rows: { key: string; label: string; value: ReturnType<typeof count> }[], other?: ReturnType<typeof count>) =>
  ({ id: 'm', breakdown: { dimension, rows, ...(other && { other }) } }) as AnalyticsMetricResult;

describe('chartRequest', () => {
  const asked = (request: ReturnType<typeof chartRequest>) => request.metrics?.[0];
  const chart = { metric: 'crm.won_value', timeRange: 'last_30_days', groupBy: 'owner', limit: 5, compareWith: null };

  it('asks for a breakdown with its number of rows', () => {
    expect(chartRequest(chart)).toEqual({
      range: 'last_30_days',
      compare: false,
      metrics: [{ id: 'crm.won_value', groupBy: 'owner', limit: 5 }],
    });
    expect(asked(chartRequest({ ...chart, limit: null }))?.limit).toBe(100);
    expect(asked(chartRequest({ ...chart, groupBy: 'hour_of_day' }))?.limit).toBe(24);
  });

  it('asks for a series or a total without rows, next to the previous period', () => {
    const series = chartRequest({ ...chart, groupBy: 'week', compareWith: 'previous_period' });
    expect(series).toMatchObject({ compare: true, metrics: [{ id: 'crm.won_value', groupBy: 'week' }] });
    expect(asked(series)).not.toHaveProperty('limit');
    expect(chartRequest({ ...chart, groupBy: 'none' }).metrics).toEqual([{ id: 'crm.won_value' }]);
  });
});

describe('insightPoints', () => {
  it('puts the previous period next to each bucket', () => {
    const { points } = insightPoints(
      {
        id: 'm',
        series: {
          bucket: 'day',
          points: [{ start: '2026-12-01', value: count(3) }, { start: '2026-12-02', value: count(null) }],
          previous: [{ start: '2026-11-29', value: count(1) }, { start: '2026-11-30', value: count(2) }],
        },
      } as AnalyticsMetricResult,
      options,
    );
    expect(points.map(({ value, previous }) => [value, previous])).toEqual([[3, 1], [null, 2]]);
  });

  it('sorts the rows, names those that are not set and puts the rest last', () => {
    const rows = [{ key: 'a', label: 'Ann', value: count(5) }, { key: 'none', label: 'none', value: count(2) }];
    const labels = (sortOrder: 'asc' | 'desc') =>
      insightPoints(breakdown('owner', rows, count(9)), { ...options, sortOrder }).points.map(({ label }) => label);
    expect(labels('desc')).toEqual(['Ann', 'Not set', 'Other']);
    expect(labels('asc')).toEqual(['Not set', 'Ann', 'Other']);
  });

  it('keeps the hours in the order of the day', () => {
    const rows = [{ key: '14', label: '14:00', value: count(8) }, { key: '9', label: '09:00', value: count(3) }];
    expect(insightPoints(breakdown('hour_of_day', rows), options).points.map(({ label }) => label)).toEqual(['09:00', '14:00']);
  });
});

it('tells an empty chart from one with numbers', () => {
  expect(hasNumbers([{ label: 'a', value: 0 }, { label: 'b', value: null }])).toBe(false);
  expect(hasNumbers([{ label: 'a', value: 0, previous: 2 }])).toBe(true);
});
