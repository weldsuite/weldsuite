/** Turns an app's answer for one metric (`POST <prefix>/metrics`) into what a chart draws. */

import type { AnalyticsMetricResult, AnalyticsMetricsRequest } from '@weldsuite/app-api-client/schemas/analytics';
import {
  INSIGHT_COMPARE_PREVIOUS,
  INSIGHT_MAX_ROWS,
  INSIGHT_NO_GROUPING,
  type InsightChartInput,
  type InsightSortOrder,
} from '@weldsuite/app-api-client/schemas/insights';
import { NOT_SET_KEY } from '@/components/analytics/analytics-breakdown-card';
import { formatBucketStart, numericValue, primaryCurrency } from '@/components/analytics/analytics-format';
import { relabelBreakdown, type KeyedRowLabels } from '@/components/analytics/use-keyed-breakdown';
import { isBreakdown } from './chart-types';

/** Hours of the day are all shown, in the order of the day; every other dimension is sorted by its numbers. */
const HOUR_OF_DAY = 'hour_of_day';

export type InsightChartQuery = Pick<InsightChartInput, 'metric' | 'timeRange' | 'groupBy' | 'limit' | 'compareWith'>;

/** What a chart asks the app that owns its metric. */
export function chartRequest({ metric, timeRange, groupBy, limit, compareWith }: InsightChartQuery): AnalyticsMetricsRequest {
  return {
    range: timeRange,
    compare: compareWith === INSIGHT_COMPARE_PREVIOUS,
    metrics: [
      {
        id: metric,
        ...(groupBy !== INSIGHT_NO_GROUPING && { groupBy }),
        ...(isBreakdown(groupBy) && { limit: groupBy === HOUR_OF_DAY ? 24 : (limit ?? INSIGHT_MAX_ROWS) }),
      },
    ],
  };
}

export interface InsightPoint {
  label: string;
  /** `null` where nothing was measured: a rate of nothing, a duration without records. */
  value: number | null;
  /** The same bucket of the previous period. */
  previous?: number | null;
}

export interface InsightPoints {
  points: InsightPoint[];
  /** The currency amounts are drawn in: the largest one of the answer. */
  currency: string | null;
}

interface PointsOptions {
  locale: string;
  sortOrder: InsightSortOrder;
  /** Names of rows that arrive as a raw key. */
  rowLabels: KeyedRowLabels;
  otherLabel: string;
  notSetLabel: string;
}

export function insightPoints(result: AnalyticsMetricResult, options: PointsOptions): InsightPoints {
  const { series, breakdown } = result;
  if (series) {
    const currency = primaryCurrency([...series.points, ...(series.previous ?? [])].map(({ value }) => value));
    return {
      currency,
      points: series.points.map(({ start, value }, index) => {
        const before = series.previous?.[index];
        return {
          label: formatBucketStart(options.locale, series.bucket, start),
          value: numericValue(value, currency),
          ...(before && { previous: numericValue(before.value, currency) }),
        };
      }),
    };
  }
  if (!breakdown) return { points: [], currency: null };

  const { rows, other, dimension } = relabelBreakdown(breakdown, options.rowLabels);
  const currency = primaryCurrency([...rows.map(({ value }) => value), ...(other ? [other] : [])]);
  const points = rows.map(({ key, label, value }) => ({
    key,
    label: key === NOT_SET_KEY ? options.notSetLabel : label,
    value: numericValue(value, currency),
  }));
  if (dimension === HOUR_OF_DAY) {
    points.sort((a, b) => Number.parseInt(a.key, 10) - Number.parseInt(b.key, 10));
  } else {
    // The rows are the largest ones either way; the order is how they are shown.
    const direction = options.sortOrder === 'asc' ? 1 : -1;
    points.sort((a, b) => direction * ((a.value ?? 0) - (b.value ?? 0)));
  }
  const drawn: InsightPoint[] = points.map(({ label, value }) => ({ label, value }));
  if (other) drawn.push({ label: options.otherLabel, value: numericValue(other, currency) });
  return { points: drawn, currency };
}

/** Nothing happened: a chart of it would be an empty frame. */
export const hasNumbers = (points: readonly InsightPoint[]) => points.some(({ value, previous }) => Boolean(value) || Boolean(previous));
