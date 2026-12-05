/**
 * Charts on a slide: the types to pick from, the table a new chart starts
 * with, and the checks the data grid runs before it writes a table back.
 * The data and the look live in the element's `chart` value, a small
 * workbook the engine's chart functions read and change (`chartFromData`,
 * `setChartData`, `setChartOptions`).
 */

import { CHART_LIMITS, chartOf, chartRows, chartFromData, type ChartCell, type ChartPatch, type ChartValue, type NewElement } from '@weldsuite/slides-engine';
import { centered } from './shapes';

export type ChartType = NonNullable<ChartPatch['type']>;

/** The chart types, in the order the picker shows them. */
export const CHART_TYPE_LIST: readonly ChartType[] = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter'];

/** Stacking applies to these. */
export function canStack(type: ChartType): boolean {
  return type === 'column' || type === 'bar' || type === 'area';
}

/** What a new chart shows until its data is edited: three series over four categories (a scatter chart, x and y pairs). */
export function sampleRows(type: ChartType, labels: { category: string; series: string }): ChartCell[][] {
  if (type === 'scatter') {
    return [
      ['X', `${labels.series} 1`],
      [1, 3],
      [2, 5],
      [3, 4],
      [4, 8],
      [5, 7],
    ];
  }
  if (type === 'pie' || type === 'doughnut') {
    return [
      [labels.category, `${labels.series} 1`],
      [`${labels.category} 1`, 40],
      [`${labels.category} 2`, 30],
      [`${labels.category} 3`, 20],
      [`${labels.category} 4`, 10],
    ];
  }
  return [
    [labels.category, `${labels.series} 1`, `${labels.series} 2`, `${labels.series} 3`],
    [`${labels.category} 1`, 4.3, 2.4, 2],
    [`${labels.category} 2`, 2.5, 4.4, 2],
    [`${labels.category} 3`, 3.5, 1.8, 3],
    [`${labels.category} 4`, 4.5, 2.8, 5],
  ];
}

/** A new chart element in the middle of the slide. */
export function newChart(type: ChartType, slide: { width: number; height: number }, labels: { category: string; series: string; title?: string }): NewElement {
  const w = Math.min(slide.width - 160, 600);
  const h = Math.min(slide.height - 140, 360);
  const chart: ChartValue = chartFromData(type, sampleRows(type, labels), { ...(labels.title ? { title: labels.title } : {}), legend: type === 'scatter' ? 'none' : 'bottom' });
  return { type: 'chart', ...centered(slide, w, h), chart };
}

/** The chart value of an element, or null when it has none the engine can read. */
export function chartValueOf(chart: unknown): ChartValue | null {
  return chartOf(chart) ? (chart as ChartValue) : null;
}

/** The type of a chart value. */
export function typeOf(chart: unknown): ChartType {
  return chartOf(chart)?.chart.type ?? 'column';
}

/** The table a chart shows, padded so there is always a header row and a cell to type in. */
export function gridRows(chart: ChartValue): ChartCell[][] {
  const rows = chartRows(chart);
  return rows.length ? rows : [['']];
}

/** A cell as typed: numbers become numbers, empty is empty, the rest stays text. */
export function parseCell(text: string): ChartCell {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed.replace(',', '.'));
  return Number.isFinite(n) && /^[-+]?(\d+([.,]\d*)?|[.,]\d+)(e[-+]?\d+)?$/i.test(trimmed) ? n : text;
}

/** How a cell is shown in its input. */
export function showCell(value: ChartCell): string {
  return value === null || value === undefined ? '' : String(value);
}

/** Rows and columns the grid allows: what the engine's limits let one chart hold. */
export function gridLimits(): { rows: number; cols: number } {
  return { rows: Math.min(200, Math.floor(CHART_LIMITS.cells / 8)), cols: 11 };
}

/** The grid as rows of equal length, with no trailing empty rows or columns beyond the header. */
export function tidyRows(rows: ChartCell[][]): ChartCell[][] {
  const width = Math.max(1, ...rows.map((r) => r.length));
  let table = rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? null));
  while (table.length > 2 && table[table.length - 1]!.every((v) => v === null)) table = table.slice(0, -1);
  return table;
}
