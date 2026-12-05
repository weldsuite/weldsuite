import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { CHART_TYPES, type ChartType } from '@weldsuite/sheets-engine';
import { describe, expect, it } from 'vitest';
import { insertElements } from '../editing/commands';
import { newPresentation } from '../model/defaults';
import { isNode, isPatchFor } from '../model/schema';
import type { ElementNode } from '../model/types';
import { applyOp } from '../ops/apply';
import { validateOp } from '../ops/validate';
import { buildSlideDisplay, type DisplayItem } from '../display/display';
import { displayToSvg } from '../display/svg';
import { DEFAULT_COLOR_CONTEXT, resolveColor } from '../resolve/color';
import { isWellFormedSnapshot } from '../serialize/snapshot-shape';
import { counterIds } from '../test-support';
import { accentColor, chartDisplayItems, niceScale } from './draw';
import { CHART_LIMITS, chartDataOf, chartFromData, chartOf, chartRows, chartValueFrom, isChartValue, setChartData, setChartOptions, type ChartValue } from './value';

const measurer = new MetricsMeasurer();

const SALES = [
  ['', 'Revenue', 'Costs'],
  ['Q1', 120, 80],
  ['Q2', 150, 95],
  ['Q3', 90, 110],
  ['Q4', 180, 100],
];

function element(chart: unknown, extra: Partial<ElementNode> = {}): ElementNode {
  return { id: 'el1', kind: 'element', type: 'chart', owner: 's1', order: 'a0', x: 100, y: 50, w: 480, h: 320, chart, ...extra };
}

function flat(items: DisplayItem[]): DisplayItem[] {
  return items.flatMap((i) => (i.kind === 'group' ? [i, ...flat(i.items)] : [i]));
}

function texts(items: DisplayItem[]): string[] {
  return flat(items).flatMap((i) => (i.kind === 'text' ? [i.text] : []));
}

function fills(items: DisplayItem[]): string[] {
  return flat(items).flatMap((i) => (i.kind === 'path' && i.fill?.kind === 'solid' ? [i.fill.color] : []));
}

describe('chart values', () => {
  it('makes a chart from a table and reads it back', () => {
    const value = chartFromData('column', SALES, { title: 'Sales' });
    expect(isChartValue(value)).toBe(true);
    const at = chartOf(value)!;
    expect(at.chart.type).toBe('column');
    expect(at.chart.title).toBe('Sales');
    expect(at.chart.series).toHaveLength(2);
    const data = chartDataOf(value)!;
    expect(data.categories).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    expect(data.series.map((s) => s.name)).toEqual(['Revenue', 'Costs']);
    expect(data.series[0]!.values).toEqual([120, 150, 90, 180]);
    expect(chartRows(value)).toEqual(SALES);
  });

  it('makes every chart type sheets-engine has', () => {
    for (const type of CHART_TYPES) {
      const value = chartFromData(type, SALES);
      expect(isChartValue(value), type).toBe(true);
      expect(chartOf(value)!.chart.type).toBe(type);
    }
    // Scatter: the first column is the x values.
    const scatter = chartFromData('scatter', [
      ['x', 'y'],
      [1, 2],
      [2, 4],
      [3, 5],
    ]);
    const data = chartDataOf(scatter)!;
    expect(data.series[0]!.x).toEqual([1, 2, 3]);
    expect(data.series[0]!.values).toEqual([2, 4, 5]);
  });

  it('updates the data and keeps the look', () => {
    const value = setChartOptions(chartFromData('bar', SALES, { title: 'Sales', colors: ['#112233'] }), { stacking: 'stacked', legend: 'right' });
    const next = setChartData(value, [
      ['', 'Revenue'],
      ['Jan', 5],
      ['Feb', 7],
    ]);
    const at = chartOf(next)!;
    expect(at.chart).toMatchObject({ type: 'bar', title: 'Sales', stacking: 'stacked', legend: 'right' });
    expect(at.chart.series).toHaveLength(1);
    expect(at.chart.series[0]!.color).toBe('#112233');
    expect(chartDataOf(next)!.series[0]!.values).toEqual([5, 7]);
  });

  it('changes type between scatter and the others', () => {
    const scatter = setChartOptions(chartFromData('line', SALES), { type: 'scatter' });
    expect(chartOf(scatter)!.chart.categories).toBeUndefined();
    expect(chartOf(scatter)!.chart.series[0]!.x).toBeDefined();
    const back = setChartOptions(scatter, { type: 'column', title: 'Back' });
    expect(chartOf(back)!.chart.categories).toBeDefined();
    expect(chartOf(back)!.chart.title).toBe('Back');
  });

  it('turns any workbook into values only', () => {
    const base = chartFromData('column', SALES);
    const sheet = base.sheets[0]!;
    const withFormula = {
      version: 1 as const,
      sheets: [{ ...sheet, cells: [...sheet.cells.filter(([r, c]) => !(r === 1 && c === 1)), [1, 1, { v: 120, f: 'SUM(100,20)' }]] as typeof sheet.cells, merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }] }],
    };
    expect(isChartValue(withFormula)).toBe(false);
    const value = chartValueFrom(withFormula, sheet.charts![0]!)!;
    expect(isChartValue(value)).toBe(true);
    expect(value.sheets[0]!.cells.find(([r, c]) => r === 1 && c === 1)![2]).toEqual({ v: 120 });
  });

  it('refuses values that are not a chart workbook', () => {
    const good = chartFromData('pie', SALES);
    const sheet = good.sheets[0]!;
    const variant = (patch: object): ChartValue => ({ ...good, sheets: [{ ...sheet, ...patch }] }) as ChartValue;
    expect(isChartValue(good)).toBe(true);
    expect(isChartValue({ ...good, version: 2 })).toBe(false);
    expect(isChartValue(variant({ charts: [] }))).toBe(false);
    expect(isChartValue(variant({ charts: [sheet.charts![0], { ...sheet.charts![0], id: 'c2' }] }))).toBe(false);
    expect(isChartValue(variant({ cells: [[0, 0, { v: 1, f: 'A2' }]] }))).toBe(false);
    expect(isChartValue(variant({ cells: [[0, 0, { v: 1, s: 'not json' }]] }))).toBe(false);
    expect(isChartValue(variant({ cells: Array.from({ length: CHART_LIMITS.cells + 1 }, (_, i) => [i, 0, { v: i }]) }))).toBe(false);
    expect(isChartValue(variant({ filter: { range: { r1: 0, c1: 0, r2: 1, c2: 1 }, columns: [] } }))).toBe(false);
    // Series names are references or quoted text, never formulas to evaluate.
    const chart = sheet.charts![0]!;
    expect(isChartValue(variant({ charts: [{ ...chart, series: [{ ...chart.series[0]!, name: '"Revenue"' }] }] }))).toBe(true);
    expect(isChartValue(variant({ charts: [{ ...chart, series: [{ ...chart.series[0]!, name: 'SEQUENCE(1000,1000)' }] }] }))).toBe(false);
    expect(isChartValue(variant({ charts: [{ ...chart, series: [{ ...chart.series[0]!, values: 'SUM(A1:A3)' }] }] }))).toBe(false);
    expect(isChartValue(variant({ charts: [{ ...chart, type: 'radar' }] }))).toBe(false);
  });

  it('is checked on every node and change that carries one', () => {
    const value = chartFromData('column', SALES);
    expect(isNode(element(value))).toBe(true);
    expect(isNode(element({ version: 1, sheets: [] }))).toBe(false);
    expect(isPatchFor('element', { chart: value }, 'chart')).toBe(true);
    expect(isPatchFor('element', { chart: { anything: true } }, 'chart')).toBe(false);
    expect(isPatchFor('element', { chart: value }, 'shape')).toBe(false);

    const makeId = counterIds('c_');
    const p = newPresentation({}, makeId);
    const slide = p.slides()[0]!.id;
    const { op, ids } = insertElements(p, slide, [{ type: 'chart', x: 0, y: 0, w: 400, h: 300, chart: value }], {}, makeId);
    expect(validateOp(p, op)).toBeNull();
    applyOp(p, op);
    expect(validateOp(p, { type: 'set', id: ids[0]!, patch: { chart: setChartData(value, [['', 'A'], ['x', 1]]) } })).toBeNull();
    expect(validateOp(p, { type: 'set', id: ids[0]!, patch: { chart: { ...value, sheets: [{ ...value.sheets[0]!, charts: [] }] } } })).not.toBeNull();
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
  });
});

describe('drawing charts', () => {
  it('draws title, legend, axes and bars in the theme accents', () => {
    const out: DisplayItem[] = [];
    expect(chartDisplayItems(element(chartFromData('column', SALES, { title: 'Sales' })), DEFAULT_COLOR_CONTEXT, out, { measurer })).toBe(true);
    const words = texts(out);
    expect(words).toContain('Sales');
    expect(words).toEqual(expect.arrayContaining(['Revenue', 'Costs', 'Q1', 'Q4', '0', '200']));
    const accent1 = resolveColor(accentColor(0), DEFAULT_COLOR_CONTEXT).hex;
    const accent2 = resolveColor(accentColor(1), DEFAULT_COLOR_CONTEXT).hex;
    // Eight bars and two legend swatches.
    expect(fills(out).filter((c) => c === accent1)).toHaveLength(5);
    expect(fills(out).filter((c) => c === accent2)).toHaveLength(5);
    // Everything stays inside the element.
    for (const item of flat(out)) {
      if (item.kind === 'path') {
        expect(item.box.x).toBeGreaterThanOrEqual(100 - 0.01);
        expect(item.box.x + item.box.w).toBeLessThanOrEqual(580 + 0.01);
        expect(item.box.y + item.box.h).toBeLessThanOrEqual(370 + 0.01);
      }
    }
  });

  it('draws every chart type, with own series colours where set', () => {
    for (const type of CHART_TYPES as readonly ChartType[]) {
      const out: DisplayItem[] = [];
      const ok = chartDisplayItems(element(chartFromData(type, SALES, { colors: [undefined, '#123456'], xTitle: 'Quarter', yTitle: 'EUR' })), DEFAULT_COLOR_CONTEXT, out, { measurer });
      expect(ok, type).toBe(true);
      expect(flat(out).some((i) => i.kind === 'path'), type).toBe(true);
      if (type !== 'pie' && type !== 'doughnut') {
        expect(texts(out), type).toEqual(expect.arrayContaining(['Quarter', 'EUR']));
        const strokes = flat(out).flatMap((i) => (i.kind === 'path' && i.stroke?.paint.kind === 'solid' ? [i.stroke.paint.color] : []));
        expect([...fills(out), ...strokes], type).toContain('#123456');
      }
    }
  });

  it('slices a pie in accent order, starting at the top', () => {
    const out: DisplayItem[] = [];
    chartDisplayItems(element(chartFromData('pie', SALES, { legend: 'none' })), DEFAULT_COLOR_CONTEXT, out, { measurer });
    const slices = flat(out).filter((i): i is Extract<DisplayItem, { kind: 'path' }> => i.kind === 'path' && i.fill?.kind === 'solid');
    expect(slices).toHaveLength(4);
    expect(slices.map((s) => (s.fill as { color: string }).color)).toEqual([0, 1, 2, 3].map((i) => resolveColor(accentColor(i), DEFAULT_COLOR_CONTEXT).hex));
    const first = slices[0]!.d[0]!;
    // The first slice starts straight above the centre.
    const cx = 100 + 240;
    expect(first[0]).toBe('M');
    expect((first as ['M', number, number])[1]).toBeCloseTo(cx, 0);
  });

  it('keeps the placeholder for a chart without data', () => {
    const empty: DisplayItem[] = [];
    expect(chartDisplayItems(element(undefined), DEFAULT_COLOR_CONTEXT, empty)).toBe(false);
    expect(chartDisplayItems(element(chartFromData('column', [['', 'A'], ['x', null]])), DEFAULT_COLOR_CONTEXT, empty)).toBe(false);
    expect(empty).toHaveLength(0);

    const makeId = counterIds('d_');
    const p = newPresentation({}, makeId);
    const slide = p.slides()[0]!.id;
    const { op } = insertElements(p, slide, [{ type: 'chart', x: 10, y: 10, w: 400, h: 300 }], {}, makeId);
    applyOp(p, op);
    const display = buildSlideDisplay(p, slide, { mode: 'show', measurer });
    const group = display.items.find((i) => i.kind === 'group' && i.items.length && flat(i.items).every((x) => x.kind === 'path'));
    expect(group).toBeDefined();
  });

  it('draws in slides, SVG included, in the theme font', () => {
    const makeId = counterIds('e_');
    const p = newPresentation({}, makeId);
    const slide = p.slides()[0]!.id;
    const { op, ids } = insertElements(p, slide, [{ type: 'chart', x: 40, y: 40, w: 600, h: 400, chart: chartFromData('line', SALES, { title: 'Trend <&>' }) }], {}, makeId);
    applyOp(p, op);
    const display = buildSlideDisplay(p, slide, { mode: 'show', measurer });
    const group = display.items.find((i) => i.kind === 'group' && i.id === ids[0]) as Extract<DisplayItem, { kind: 'group' }>;
    expect(texts(group.items)).toContain('Trend <&>');
    const theme = p.themes()[0]!;
    expect(flat(group.items).find((i) => i.kind === 'text')).toMatchObject({ font: { family: theme.fonts.body } });
    const svg = displayToSvg(display);
    expect(svg).toContain('Trend &lt;&amp;&gt;');
    expect(svg).not.toContain('NaN');
  });

  it('picks round ticks', () => {
    expect(niceScale([12, 87], 5, true).ticks).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceScale([-3, 7], 5, true)).toMatchObject({ min: -4, max: 8 });
    // Values far from zero keep their own range unless zero is wanted.
    expect(niceScale([100, 104], 4, false).min).toBeGreaterThan(90);
    expect(niceScale([100, 104], 4, true).min).toBe(0);
    expect(niceScale([], 5, true).ticks.length).toBeGreaterThan(1);
  });
});
