/**
 * WeldInsights' saved reports (ADR EVT-023, phase 9): `/api/insights/*`. The
 * Rust side is `rust/modules/insights`; both must describe the same JSON.
 *
 * A report is a page of charts. A chart is a metric of an app's catalogue
 * (`./analytics`) with how to group and draw it; it holds no numbers. The app
 * that owns the metric answers it (`POST <app prefix>/metrics`), so a reader
 * only sees what they may see in that app.
 */

import { z } from 'zod';
import { ANALYTICS_BUCKETS, analyticsMetricSchema, analyticsRangeParamSchema } from './analytics';

/** How a chart is drawn. */
export const INSIGHT_CHART_TYPES = [
  'number',
  'line-chart',
  'area-chart',
  'bar-multiple',
  'bar-mixed',
  'pie-label',
  'pie-donut',
  'radar-lines',
  'radial-simple',
] as const;
export type InsightChartType = (typeof INSIGHT_CHART_TYPES)[number];

/** `groupBy` of a chart that only has its metric's total. */
export const INSIGHT_NO_GROUPING = 'none';

/** `compareWith` of a chart that also shows the period of the same length before. */
export const INSIGHT_COMPARE_PREVIOUS = 'previous_period';

/** The most rows a breakdown asks for (`POST …/metrics` allows up to 100). */
export const INSIGHT_MAX_ROWS = 100;

export const insightSortOrders = ['asc', 'desc'] as const;
export type InsightSortOrder = (typeof insightSortOrders)[number];

/** A chart's place in the report's grid of twelve columns. */
export const insightLayoutSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  minW: z.number().optional(),
  minH: z.number().optional(),
});
export type InsightLayout = z.infer<typeof insightLayoutSchema>;

export const insightReportSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  chartCount: z.number().int(),
  /** The user id of who made it. */
  createdById: z.string().nullable(),
  /** The reader made it, or may manage every report: they may change it and its charts. */
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InsightReport = z.infer<typeof insightReportSchema>;

export const insightChartSchema = z.object({
  id: z.string(),
  reportId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  chartType: z.enum(INSIGHT_CHART_TYPES),
  /** The app whose metric it draws, by its permission code (`weldcrm`). */
  entity: z.string(),
  /** The metric's id in that app's catalogue (`crm.won_value`). */
  metric: z.string(),
  /** A range preset, or `YYYY-MM-DD..YYYY-MM-DD`. */
  timeRange: z.string(),
  /** A bucket (`week`), a dimension (`owner`) or `none`. */
  groupBy: z.string(),
  sortOrder: z.enum(insightSortOrders),
  /** At most this many rows of a breakdown; `null` for as many as there are, up to `INSIGHT_MAX_ROWS`. */
  limit: z.number().int().nullable(),
  /** `previous_period`, or `null` without a comparison. */
  compareWith: z.literal(INSIGHT_COMPARE_PREVIOUS).nullable(),
  color: z.string(),
  smoothCurve: z.boolean(),
  fillArea: z.boolean(),
  showDataLabels: z.boolean(),
  showLegend: z.boolean(),
  /** `null` until someone arranged the report. */
  layout: insightLayoutSchema.nullable(),
});
export type InsightChart = z.infer<typeof insightChartSchema>;

/** `GET /api/insights/reports/{id}`. */
export const insightReportDetailSchema = z.object({
  report: insightReportSchema,
  charts: z.array(insightChartSchema),
});
export type InsightReportDetail = z.infer<typeof insightReportDetailSchema>;

/** One app of `GET /api/insights/metrics`: what a chart of it can show. */
export const insightAppMetricsSchema = z.object({
  app: z.string(),
  metrics: z.array(analyticsMetricSchema),
});
export type InsightAppMetrics = z.infer<typeof insightAppMetricsSchema>;

/** `POST /api/insights/reports`; every field optional for `PUT …/{id}`. */
export const insightReportInputSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(2000).optional(),
});
export type InsightReportInput = z.infer<typeof insightReportInputSchema>;

/** `POST …/charts` and `PUT …/charts/{id}`: the whole chart but its place. */
export const insightChartInputSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(2000).optional(),
  chartType: z.enum(INSIGHT_CHART_TYPES),
  entity: z.string().min(1).max(50),
  metric: z.string().min(1).max(100),
  timeRange: analyticsRangeParamSchema,
  groupBy: z.string().min(1).max(50),
  sortOrder: z.enum(insightSortOrders),
  limit: z.number().int().min(1).max(INSIGHT_MAX_ROWS).nullable(),
  compareWith: z.literal(INSIGHT_COMPARE_PREVIOUS).nullable(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  smoothCurve: z.boolean(),
  fillArea: z.boolean(),
  showDataLabels: z.boolean(),
  showLegend: z.boolean(),
});
export type InsightChartInput = z.infer<typeof insightChartInputSchema>;

/** `PATCH …/charts/layouts`. */
export interface InsightChartPlace {
  chartId: string;
  layout: InsightLayout;
}

/** Whether a chart's `groupBy` cuts time into pieces, rather than naming a dimension. */
export function isTimeBucket(groupBy: string): groupBy is (typeof ANALYTICS_BUCKETS)[number] {
  return (ANALYTICS_BUCKETS as readonly string[]).includes(groupBy);
}
