/**
 * App analytics (ADR EVT-023): the metric catalogue and the answers of every
 * app's analytics routes, `GET /api/<app>-analytics/overview` and
 * `POST /api/<app>-analytics/metrics`. The Rust side is
 * `rust/crates/analytics` (`response.rs`); both must describe the same JSON.
 *
 * Numbers count only the records the caller can see in that app. Days, weeks
 * and months follow the workspace's time zone. Money is integer minor units
 * per currency (cents for EUR), never a float.
 */

import { z } from 'zod';

/** Preset ranges; a custom range is `YYYY-MM-DD..YYYY-MM-DD` (both days included). */
export const ANALYTICS_RANGE_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_14_days',
  'last_30_days',
  'last_90_days',
  'last_180_days',
  'last_365_days',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
  'all_time',
] as const;
export type AnalyticsRangePreset = (typeof ANALYTICS_RANGE_PRESETS)[number];

/** What an overview opens on. */
export const DEFAULT_ANALYTICS_RANGE: AnalyticsRangePreset = 'last_30_days';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `range` as a query or body value: a preset or `from..to`. */
export const analyticsRangeParamSchema = z.union([
  z.enum(ANALYTICS_RANGE_PRESETS),
  z.string().regex(/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/),
]);
export type AnalyticsRangeParam = z.infer<typeof analyticsRangeParamSchema>;

/** `a..b` for a custom range. */
export function customAnalyticsRange(from: string, to: string): string {
  return `${from}..${to}`;
}

export const ANALYTICS_BUCKETS = ['hour', 'day', 'week', 'month', 'quarter', 'year'] as const;
export type AnalyticsBucket = (typeof ANALYTICS_BUCKETS)[number];

export const ANALYTICS_METRIC_KINDS = ['count', 'money', 'ratio', 'duration'] as const;
export type AnalyticsMetricKind = (typeof ANALYTICS_METRIC_KINDS)[number];

/** Which way is good: more won deals is, a longer reply time is not. */
export const ANALYTICS_POLARITIES = ['higher_is_better', 'lower_is_better', 'neutral'] as const;
export type AnalyticsPolarity = (typeof ANALYTICS_POLARITIES)[number];

/** `live` reads the tenant database when asked; `history` reads the lakehouse. */
export const ANALYTICS_SOURCES = ['live', 'history'] as const;
export type AnalyticsSource = (typeof ANALYTICS_SOURCES)[number];

/** One entry of the metric catalogue. */
export const analyticsMetricSchema = z.object({
  /** `<app>.<name>`, e.g. `crm.won_value`. */
  id: z.string(),
  /** The permission app code (`weldcrm`). */
  app: z.string(),
  /** i18n key of the label, from `t.analytics.metrics`, e.g. `crm.wonValue`. */
  labelKey: z.string(),
  /** One English line, written to be read by WeldAgent too. */
  description: z.string(),
  kind: z.enum(ANALYTICS_METRIC_KINDS),
  polarity: z.enum(ANALYTICS_POLARITIES),
  /** Time buckets a series of it can use. */
  buckets: z.array(z.enum(ANALYTICS_BUCKETS)),
  /** Dimensions a breakdown of it can use (`owner`, `stage`, …). */
  dimensions: z.array(z.string()),
  /** Filters it reads (`pipelineId`); any other is refused with `BAD_FILTER`. */
  filters: z.array(z.string()),
  /** Compared with the previous period of the same length. */
  compare: z.boolean(),
  source: z.enum(ANALYTICS_SOURCES),
  /** One of the three or four numbers that stand for the app on WeldInsights. */
  headline: z.boolean(),
});
export type AnalyticsMetric = z.infer<typeof analyticsMetricSchema>;

/** An amount in one currency, in its minor units (cents). */
export const analyticsMoneySchema = z.object({
  currency: z.string(),
  minor: z.number().int(),
});
export type AnalyticsMoney = z.infer<typeof analyticsMoneySchema>;

/** One value of a metric, by its kind. */
export const analyticsValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('count'), value: z.number().int() }),
  z.object({
    kind: z.literal('money'),
    /** Per currency, the largest total first. Empty when there is nothing. */
    totals: z.array(analyticsMoneySchema),
  }),
  z.object({
    kind: z.literal('ratio'),
    numerator: z.number().int(),
    denominator: z.number().int(),
    /** `numerator / denominator` from 0 to 1, four decimals; `null` when there is no denominator. */
    value: z.number().nullable(),
  }),
  z.object({
    kind: z.literal('duration'),
    /** `null` when nothing was measured. */
    medianSeconds: z.number().int().nullable(),
    averageSeconds: z.number().int().nullable(),
    /** How many durations were measured. */
    count: z.number().int(),
  }),
]);
export type AnalyticsValue = z.infer<typeof analyticsValueSchema>;

/** The change against the previous period. */
export const analyticsChangeSchema = z.object({
  direction: z.enum(['up', 'down', 'flat']),
  /** Percent change, one decimal; `null` when the previous value was 0 or missing. */
  percent: z.number().nullable(),
  /** From the metric's polarity: `null` for a neutral metric or no change. */
  good: z.boolean().nullable(),
});
export type AnalyticsChange = z.infer<typeof analyticsChangeSchema>;

/** The days an answer covers, in the workspace's time zone. */
export const analyticsRangeSchema = z.object({
  /** The preset, or `custom`. */
  key: z.union([z.enum(ANALYTICS_RANGE_PRESETS), z.literal('custom')]),
  /** First day, included. */
  from: isoDay,
  /** Last day, included. */
  to: isoDay,
  /** The IANA zone the days are cut in (`Europe/Amsterdam`); `UTC` when the workspace set none. */
  timeZone: z.string(),
  /** The bucket a series over the whole range uses. */
  bucket: z.enum(ANALYTICS_BUCKETS),
  /** The period compared with; `null` without comparison. */
  previous: z.object({ from: isoDay, to: isoDay }).nullable(),
  /** The plan's history window cut the start of the range (history metrics on Free and Starter). */
  limited: z.boolean(),
});
export type AnalyticsRange = z.infer<typeof analyticsRangeSchema>;

/** One bucket of a series. */
export const analyticsPointSchema = z.object({
  /** The bucket's first day (`2026-03-09`), or its first hour (`2026-03-09T14:00`) for `hour`. */
  start: z.string(),
  value: analyticsValueSchema,
});
export type AnalyticsPoint = z.infer<typeof analyticsPointSchema>;

/** One group of a breakdown. */
export const analyticsRowSchema = z.object({
  /** The dimension's key (an owner's user id, a stage id, `none`). */
  key: z.string(),
  /** What to show for it; a name looked up when the answer was made. */
  label: z.string(),
  value: analyticsValueSchema,
  previous: analyticsValueSchema.nullable(),
});
export type AnalyticsRow = z.infer<typeof analyticsRowSchema>;

/** A number with its comparison: a KPI tile. */
export const analyticsKpiSchema = z.object({
  metric: z.string(),
  value: analyticsValueSchema,
  previous: analyticsValueSchema.nullable(),
  change: analyticsChangeSchema.nullable(),
});
export type AnalyticsKpi = z.infer<typeof analyticsKpiSchema>;

/** A metric over time. `previous` holds the compared period's points, bucket by bucket. */
export const analyticsSeriesSchema = z.object({
  metric: z.string(),
  bucket: z.enum(ANALYTICS_BUCKETS),
  points: z.array(analyticsPointSchema),
  previous: z.array(analyticsPointSchema).nullable(),
});
export type AnalyticsSeries = z.infer<typeof analyticsSeriesSchema>;

/** A metric per value of a dimension, the largest first. */
export const analyticsBreakdownSchema = z.object({
  metric: z.string(),
  dimension: z.string(),
  rows: z.array(analyticsRowSchema),
  /** Everything past the shown rows, together; `null` when nothing was left out. */
  other: analyticsValueSchema.nullable(),
});
export type AnalyticsBreakdown = z.infer<typeof analyticsBreakdownSchema>;

/** `GET /api/<app>-analytics/overview?range=&compare=` (WeldCRM's also `&ownerId=`): the whole overview page in one answer. */
export const analyticsOverviewSchema = z.object({
  app: z.string(),
  /** When the numbers were read (ISO 8601). */
  asOf: z.string(),
  range: analyticsRangeSchema,
  /** The catalogue entries the answer uses, so the page can label and format them. */
  metrics: z.array(analyticsMetricSchema),
  kpis: z.array(analyticsKpiSchema),
  series: z.array(analyticsSeriesSchema),
  breakdowns: z.array(analyticsBreakdownSchema),
});
export type AnalyticsOverview = z.infer<typeof analyticsOverviewSchema>;

/** One metric asked of `POST …/metrics`. */
export const analyticsMetricQuerySchema = z.object({
  id: z.string(),
  /** A bucket for a series, a dimension for a breakdown; the total alone when left out. */
  groupBy: z.string().optional(),
  /** At most this many rows in a breakdown (1 to 100, 10 by default). */
  limit: z.number().int().min(1).max(100).optional(),
  /** Narrows the metric (`{ "pipelineId": "pl_1" }`); each metric lists what it reads. */
  filters: z.record(z.string(), z.string()).optional(),
});
export type AnalyticsMetricQuery = z.infer<typeof analyticsMetricQuerySchema>;

/** The body of `POST /api/<app>-analytics/metrics`: some metrics, the app's headline metrics, or both. */
export const analyticsMetricsRequestSchema = z
  .object({
    range: analyticsRangeParamSchema.optional(),
    /** Compare with the previous period of the same length (default true). */
    compare: z.boolean().optional(),
    /** Also the app's headline metrics, as totals, before `metrics` (what WeldInsights shows). */
    headlines: z.boolean().optional(),
    metrics: z.array(analyticsMetricQuerySchema).max(25).optional(),
  })
  .refine((request) => request.headlines === true || (request.metrics?.length ?? 0) > 0, {
    message: 'Ask for at least one metric, or for the headlines',
    path: ['metrics'],
  });
export type AnalyticsMetricsRequest = z.infer<typeof analyticsMetricsRequestSchema>;

/** One metric's answer; `error` set and the rest empty when that metric failed. */
export const analyticsMetricResultSchema = z.object({
  id: z.string(),
  value: analyticsValueSchema.nullable(),
  previous: analyticsValueSchema.nullable(),
  change: analyticsChangeSchema.nullable(),
  /** With a bucket `groupBy`. */
  series: analyticsSeriesSchema.nullable(),
  /** With a dimension `groupBy`. */
  breakdown: analyticsBreakdownSchema.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type AnalyticsMetricResult = z.infer<typeof analyticsMetricResultSchema>;

/** `POST /api/<app>-analytics/metrics`. */
export const analyticsMetricsResponseSchema = z.object({
  app: z.string(),
  asOf: z.string(),
  range: analyticsRangeSchema,
  metrics: z.array(analyticsMetricSchema),
  results: z.array(analyticsMetricResultSchema),
});
export type AnalyticsMetricsResponse = z.infer<typeof analyticsMetricsResponseSchema>;

/**
 * `limits.analytics` in `plans.features` (see `./plan-limits`): what a plan
 * allows of analytics. The overview itself is on every plan.
 */
export const ANALYTICS_PLAN_FEATURES = ['reportBuilder', 'scheduledReports', 'exports'] as const;
export type AnalyticsPlanFeature = (typeof ANALYTICS_PLAN_FEATURES)[number];
