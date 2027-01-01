import { describe, expect, it } from 'vitest';
import type { AnalyticsMetric } from '@weldsuite/app-api-client/schemas/analytics';
import { fitChart, fitsMetric, groupingsFor, isBreakdown } from './chart-types';

type Groupable = Pick<AnalyticsMetric, 'kind' | 'buckets' | 'dimensions'>;
const wonValue: Groupable = { kind: 'money', buckets: ['day', 'week'], dimensions: ['owner', 'pipeline'] };
const openPipeline: Groupable = { kind: 'money', buckets: [], dimensions: ['stage'] };
const winRate: Groupable = { kind: 'ratio', buckets: ['day', 'week'], dimensions: ['owner'] };

describe('chart types and metrics', () => {
  it('draws time as lines, parts as slices and either as bars', () => {
    expect(groupingsFor(wonValue, 'line-chart')).toEqual(['day', 'week']);
    expect(groupingsFor(wonValue, 'pie-donut')).toEqual(['owner', 'pipeline']);
    expect(groupingsFor(wonValue, 'bar-multiple')).toEqual(['day', 'week', 'owner', 'pipeline']);
    expect(groupingsFor(wonValue, 'number')).toEqual(['day', 'week', 'none']);
  });

  it('offers no slices for a rate, which does not add up to a whole', () => {
    expect(fitsMetric(winRate, 'pie-label')).toBe(false);
    expect(fitsMetric(winRate, 'radar-lines')).toBe(true);
  });

  it('keeps the type and grouping that still fit', () => {
    expect(fitChart(wonValue, { chartType: 'area-chart', groupBy: 'week' })).toEqual({ chartType: 'area-chart', groupBy: 'week' });
    expect(fitChart(wonValue, { chartType: 'pie-label', groupBy: 'week' })).toEqual({ chartType: 'pie-label', groupBy: 'owner' });
  });

  it('switches to bars for a metric without a course over time, else to its number', () => {
    expect(fitChart(openPipeline, { chartType: 'area-chart', groupBy: 'day' })).toEqual({ chartType: 'bar-mixed', groupBy: 'stage' });
    const total: Groupable = { kind: 'count', buckets: [], dimensions: [] };
    expect(fitChart(total, { chartType: 'area-chart', groupBy: 'day' })).toEqual({ chartType: 'number', groupBy: 'none' });
  });

  it('knows a breakdown from a course over time', () => {
    expect(['owner', 'week', 'none'].map(isBreakdown)).toEqual([true, false, false]);
  });
});
