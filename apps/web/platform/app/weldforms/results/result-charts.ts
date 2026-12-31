/**
 * Which charts the Results tab has and where they sit. A form's charts follow
 * from the form itself: its activity, one per question, where people drop off
 * and where they came from. A member can move, resize and take away charts;
 * what they changed is kept per form, and everything else stays in its own
 * order, so a question added later joins at the end.
 */

import type { FormInsights, FormResultsSummary } from '@weldsuite/app-api-client/schemas/weldforms';
import { CHART_HEIGHTS, CHART_WIDTHS, arrange, closestSize, sameLayout, type ChartBox } from '@/app/weldflow/analytics/lib/chart-layout';
import { isAiSummarisable, toSummaryCard, type SummaryCardModel } from './summary-cards';

/** `w`: how many of the grid's twelve columns it takes until someone resizes it. */
export type ResultChart = { id: string; w: number } & (
  | { kind: 'activity' | 'ai' | 'dropOff' | 'sources' }
  | { kind: 'question'; card: SummaryCardModel }
);

/** A chart's size in a layout; the order of the list is the order on the page. */
interface ChartSize {
  id: string;
  w: number;
  h: number;
}

export interface ResultsLayout {
  charts: ChartSize[];
  /** The charts that were taken off the page. */
  hidden: string[];
}

export const DEFAULT_LAYOUT: ResultsLayout = { charts: [], hidden: [] };

const HALF = 6;
const FULL = 12;
/** A matrix with more columns than this gets the full width. */
const NARROW_MATRIX = 4;

function questionWidth(card: SummaryCardModel): number {
  return card.kind === 'matrix' && card.columns.length > NARROW_MATRIX ? FULL : HALF;
}

/** The charts there is something to draw for. `ai`: summaries can be made on this install. */
export function resultCharts(summary: FormResultsSummary | undefined, insights: FormInsights | undefined, ai: boolean): ResultChart[] {
  const charts: ResultChart[] = [];
  if (insights) charts.push({ id: 'activity', kind: 'activity', w: FULL });
  if (summary && summary.totalResponses > 0) {
    const cards = summary.fields.map(toSummaryCard);
    if (ai && cards.some(isAiSummarisable)) charts.push({ id: 'ai', kind: 'ai', w: FULL });
    charts.push(...cards.map((card) => ({ id: `question:${card.blockId}`, kind: 'question' as const, card, w: questionWidth(card) })));
  }
  if (insights && insights.starts > 0) {
    if (insights.dropOff.length > 0) charts.push({ id: 'dropOff', kind: 'dropOff', w: HALF });
    charts.push({ id: 'sources', kind: 'sources', w: HALF });
  }
  return charts;
}

const isId = (value: unknown): value is string => typeof value === 'string';

/** A stored layout, without whatever in it is not one. */
export function parseResultsLayout(stored: unknown): ResultsLayout {
  if (typeof stored !== 'object' || stored === null) return DEFAULT_LAYOUT;
  const { charts, hidden } = stored as { charts?: unknown; hidden?: unknown };
  const sizes = (Array.isArray(charts) ? charts : []).filter(
    (chart): chart is ChartSize => isId(chart?.id) && Number.isFinite(chart.w) && Number.isFinite(chart.h),
  );
  return {
    charts: sizes.map(({ id, w, h }) => ({ id, w: closestSize(CHART_WIDTHS, w), h: closestSize(CHART_HEIGHTS, h) })),
    hidden: (Array.isArray(hidden) ? hidden : []).filter(isId),
  };
}

/**
 * Where every chart sits: the arranged ones first, in their order, then the
 * rest in their own. One of the rest that would leave half its row empty takes all of it.
 */
export function placeResults(charts: readonly ResultChart[], layout: ResultsLayout): ChartBox[] {
  const available = new Set(charts.map(({ id }) => id));
  const hidden = new Set(layout.hidden);
  const arranged = layout.charts.filter(({ id }) => available.has(id) && !hidden.has(id));
  const known = new Set(arranged.map(({ id }) => id));
  const rest = charts.filter(({ id }) => !known.has(id) && !hidden.has(id));
  const boxes = arrange([...arranged, ...rest.map(({ id, w }) => ({ id, w, h: CHART_HEIGHTS[0] }))]);
  return boxes.map((box) => {
    const alone = !known.has(box.id) && box.x === 0 && boxes.every((other) => other === box || other.y !== box.y);
    return alone ? { ...box, w: FULL } : box;
  });
}

const toSize = ({ id, w, h }: ChartSize): ChartSize => ({ id, w, h });

/** Takes a chart off the page; the others close up. */
export function hideChart(boxes: readonly ChartBox[], hidden: readonly string[], id: string): ResultsLayout {
  return { charts: boxes.filter((box) => box.id !== id).map(toSize), hidden: [...hidden.filter((other) => other !== id), id] };
}

/** Puts a chart back, as the last one. */
export function showChart(boxes: readonly ChartBox[], hidden: readonly string[], chart: ResultChart): ResultsLayout {
  return {
    charts: [...boxes.map(toSize), { id: chart.id, w: chart.w, h: CHART_HEIGHTS[0] }],
    hidden: hidden.filter((id) => id !== chart.id),
  };
}

/** The layout to store. A chart that has nothing to draw now (another period, no answers yet) keeps its place at the end. */
export function layoutToStore(boxes: readonly ChartBox[], hidden: readonly string[], saved: ResultsLayout, charts: readonly ResultChart[]): ResultsLayout {
  const available = new Set(charts.map(({ id }) => id));
  return { charts: [...boxes.map(toSize), ...saved.charts.filter(({ id }) => !available.has(id))], hidden: [...hidden] };
}

/** Whether both show the same charts in the same places. */
export function sameResults(a: { boxes: ChartBox[]; hidden: readonly string[] }, b: { boxes: ChartBox[]; hidden: readonly string[] }): boolean {
  return sameLayout(a.boxes, b.boxes) && a.hidden.length === b.hidden.length && a.hidden.every((id) => b.hidden.includes(id));
}
