/**
 * The Flow view's period and figures (Analytics > Flow): which UTC days a range
 * covers, and what the tiles and charts read from the flow report.
 */

import { FLOW_REPORT_MAX_DAYS, type FlowReport } from '@weldsuite/app-api-client/schemas/flow-agile';

const DAY_MS = 86_400_000;

/** The ranges the picker offers, with their length in days. */
export const FLOW_RANGES = {
  last_7_days: 7,
  last_14_days: 14,
  last_30_days: 30,
  last_90_days: 90,
  last_180_days: 180,
  last_365_days: 365,
} as const;
export type FlowRange = keyof typeof FLOW_RANGES;
export const DEFAULT_FLOW_RANGE: FlowRange = 'last_30_days';

const isFlowRange = (range: string): range is FlowRange => Object.hasOwn(FLOW_RANGES, range);
const CUSTOM = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;

/** `YYYY-MM-DD` as days since 1970-01-01. */
export const dayNumber = (day: string): number => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
/** A day number as `YYYY-MM-DD`. */
export const dayOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

export interface FlowPeriod {
  /** What the picker shows as chosen. */
  range: string;
  from: string;
  to: string;
  tooLong: boolean;
}

/** The days of a range from the address. One this report doesn't offer is the last 30 days. */
export function flowPeriod(range: string, now = Date.now()): FlowPeriod {
  const custom = CUSTOM.exec(range);
  if (custom) {
    const [, from = '', to = ''] = custom;
    return { range, from, to, tooLong: dayNumber(to) - dayNumber(from) >= FLOW_REPORT_MAX_DAYS };
  }
  const preset = isFlowRange(range) ? range : DEFAULT_FLOW_RANGE;
  const today = Math.floor(now / DAY_MS);
  return { range: preset, from: dayOf(today - FLOW_RANGES[preset] + 1), to: dayOf(today), tooLong: false };
}

/** A completion as a point on the day axis: 2.5 is noon on the third day. */
export const dayPosition = (iso: string): number => Date.parse(iso) / DAY_MS;

const NOT_STARTED_OR_OVER = new Set(['backlog', 'todo', 'done', 'cancelled']);

/** The items in a stage of ongoing work on the period's last day. */
export function itemsInProgress({ cumulativeFlow: { stages, days } }: FlowReport): number {
  const counts = days.at(-1)?.counts ?? [];
  return stages.reduce((sum, stage, i) => (NOT_STARTED_OR_OVER.has(stage.status) ? sum : sum + (counts[i] ?? 0)), 0);
}

/** The bands from bottom to top: the board's last stage first, so finished work is the ground the rest stands on. */
export function flowBands({ cumulativeFlow: { stages, days } }: FlowReport) {
  return stages
    .map((stage, i) => ({
      key: stage.id,
      label: stage.name,
      color: stage.color ?? undefined,
      values: days.map((day) => day.counts[i] ?? 0),
    }))
    .reverse();
}
