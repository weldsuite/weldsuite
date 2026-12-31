/**
 * What a chart of a metric can be. A metric says which time buckets and which
 * dimensions it can be grouped by; a chart type draws one or the other. The
 * builder only offers what goes together.
 */

import {
  AreaChart,
  BarChart3,
  ChartBarBig,
  ChartLine,
  ChartPie,
  CircleDashed,
  Donut,
  Hash,
  Radar,
  type LucideIcon,
} from 'lucide-react';
import type { AnalyticsMetric } from '@weldsuite/app-api-client/schemas/analytics';
import { INSIGHT_NO_GROUPING, isTimeBucket, type InsightChartType } from '@weldsuite/app-api-client/schemas/insights';

type Groupable = Pick<AnalyticsMetric, 'kind' | 'buckets' | 'dimensions'>;

export const CHART_TYPES: readonly { id: InsightChartType; icon: LucideIcon }[] = [
  { id: 'number', icon: Hash },
  { id: 'line-chart', icon: ChartLine },
  { id: 'area-chart', icon: AreaChart },
  { id: 'bar-multiple', icon: BarChart3 },
  { id: 'bar-mixed', icon: ChartBarBig },
  { id: 'pie-label', icon: ChartPie },
  { id: 'pie-donut', icon: Donut },
  { id: 'radar-lines', icon: Radar },
  { id: 'radial-simple', icon: CircleDashed },
];

/** Drawn as one line through time. */
export const isLineType = (type: InsightChartType) => type === 'line-chart' || type === 'area-chart';

/** Drawn in the palette's colours, one per part, instead of the chart's own colour. */
export const isPartsType = (type: InsightChartType) =>
  type === 'pie-label' || type === 'pie-donut' || type === 'radial-simple';

/** A chart that can also show the previous period. */
export const canCompare = (type: InsightChartType) => type === 'number' || isLineType(type);

/** What the metric can be grouped by in a chart of this type; empty when they don't go together. */
export function groupingsFor(metric: Groupable, type: InsightChartType): string[] {
  switch (type) {
    // A number draws its course over time under it, when there is one.
    case 'number':
      return [...metric.buckets, INSIGHT_NO_GROUPING];
    case 'line-chart':
    case 'area-chart':
      return metric.buckets;
    case 'bar-multiple':
    case 'bar-mixed':
      return [...metric.buckets, ...metric.dimensions];
    // Slices are parts of a whole, which rates and durations don't add up to.
    case 'pie-label':
    case 'pie-donut':
      return metric.kind === 'count' || metric.kind === 'money' ? metric.dimensions : [];
    case 'radar-lines':
    case 'radial-simple':
      return metric.dimensions;
  }
}

export const fitsMetric = (metric: Groupable, type: InsightChartType) => groupingsFor(metric, type).length > 0;

/** A metric without a course over time is best read as bars per dimension. */
const fallbackType = (metric: Groupable): InsightChartType => (fitsMetric(metric, 'bar-mixed') ? 'bar-mixed' : 'number');

/**
 * The chart type and grouping to go on with after the metric or the type
 * changed: what was chosen when it still fits, else the closest that does.
 */
export function fitChart(
  metric: Groupable,
  { chartType, groupBy }: { chartType: InsightChartType; groupBy: string },
): { chartType: InsightChartType; groupBy: string } {
  const type = fitsMetric(metric, chartType) ? chartType : fallbackType(metric);
  const options = groupingsFor(metric, type);
  return { chartType: type, groupBy: options.includes(groupBy) ? groupBy : (options[0] ?? INSIGHT_NO_GROUPING) };
}

/** Rows per dimension, which can be sorted and cut off; a course over time can't. */
export const isBreakdown = (groupBy: string) => groupBy !== INSIGHT_NO_GROUPING && !isTimeBucket(groupBy);
