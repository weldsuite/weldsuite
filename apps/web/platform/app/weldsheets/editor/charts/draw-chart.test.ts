import { describe, expect, it } from 'vitest';
import type { Chart, ChartData } from '@weldsuite/sheets-engine';
import { automaticTitle, drawChart, sliceColor, type ChartPaint } from './draw-chart';

interface Drawn {
  text: string;
  left: number;
  right: number;
  y: number;
}

/** A canvas context that records each text's horizontal extent (6.5px a character). */
function recordingContext() {
  const drawn: Drawn[] = [];
  const state = { textAlign: 'start' as CanvasTextAlign };
  const ctx = new Proxy(state as Record<string | symbol, unknown>, {
    get(target, prop) {
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 6.5 });
      if (prop === 'fillText') {
        return (text: string, x: number, y: number) => {
          const width = text.length * 6.5;
          const align = target.textAlign;
          const left = align === 'center' ? x - width / 2 : align === 'right' || align === 'end' ? x - width : x;
          drawn.push({ text, left, right: left + width, y });
        };
      }
      if (prop in target) return target[prop];
      return () => undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, drawn };
}

const paint: ChartPaint = {
  background: '#fff',
  text: '#000',
  muted: '#666',
  grid: '#eee',
  border: '#ddd',
  format: (value) => (typeof value === 'number' ? `€${value.toLocaleString('en-US')}` : String(value ?? '')),
  emptyLabel: 'No data',
};

const chart = (type: Chart['type']): Chart => ({
  id: 'cht_1',
  type,
  series: [{ values: 'C2:C4' }],
  legend: 'none',
  anchor: { row: 0, col: 0, dx: 0, dy: 0 },
  width: 300,
  height: 200,
}) as Chart;

const data: ChartData = {
  categories: ['Rad & Tour GmbH', 'Nordic Ride AB', 'Bloom Bakery'],
  series: [{ name: 'Revenue', values: [236800, 143500, 24450], color: '#4285f4' }],
};

describe('drawChart', () => {
  // The value labels of a horizontal bar chart sit centred under their
  // gridlines, and the last gridline is at the plot's right edge: half of
  // that label was drawn outside the chart and cut off.
  it('keeps every label of a horizontal bar chart inside the chart', () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const { ctx, drawn } = recordingContext();
    drawChart(ctx, rect, chart('bar'), data, paint);
    expect(drawn.length).toBeGreaterThan(3);
    for (const text of drawn) {
      expect(text.left, text.text).toBeGreaterThanOrEqual(rect.x);
      expect(text.right, text.text).toBeLessThanOrEqual(rect.x + rect.w);
    }
  });

  it('keeps every label of a column chart inside the chart', () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const { ctx, drawn } = recordingContext();
    drawChart(ctx, rect, chart('column'), data, paint);
    for (const text of drawn) {
      expect(text.left, text.text).toBeGreaterThanOrEqual(rect.x);
      expect(text.right, text.text).toBeLessThanOrEqual(rect.x + rect.w);
    }
  });

  it('moves the first label over instead of cutting it, clear of the next one', () => {
    const { ctx, drawn } = recordingContext();
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const year: ChartData = { categories: months, series: [{ name: 'Sales', values: months.map((_, i) => i * 10), color: '#4285f4' }] };
    drawChart(ctx, { x: 0, y: 0, w: 480, h: 260 }, { ...chart('column'), width: 480, height: 260 }, year, paint);
    const labels = drawn.filter((d) => months.some((m) => m === d.text || (d.text.endsWith('…') && m.startsWith(d.text.slice(0, -1)))));
    expect(labels[0]?.text).toBe('January');
    for (let i = 1; i < labels.length; i++) expect(labels[i]!.left).toBeGreaterThan(labels[i - 1]!.right);
  });

  it('keeps the value labels of a small chart apart, and room for its plot', () => {
    for (const height of [90, 120, 160]) {
      const { ctx, drawn } = recordingContext();
      const many = Array.from({ length: 9 }, (_, i) => ({ name: `Series number ${i + 1}`, values: [100, 40, 20], color: '#4285f4' }));
      drawChart(ctx, { x: 0, y: 0, w: 260, h: height }, { ...chart('column'), legend: 'bottom', width: 260, height }, { ...data, series: many }, paint);
      const ys = drawn.filter((d) => d.text.startsWith('€')).map((d) => d.y).sort((a, b) => a - b);
      expect(ys.length, `${height}`).toBeGreaterThan(1);
      for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!, `${height}`).toBeGreaterThanOrEqual(12);
    }
  });

  it('says how many legend entries a small chart leaves out', () => {
    const { ctx, drawn } = recordingContext();
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `Series ${i + 1}`, values: [100, 40, 20], color: '#4285f4' }));
    drawChart(ctx, { x: 0, y: 0, w: 260, h: 120 }, { ...chart('column'), legend: 'bottom', width: 260, height: 120 }, { ...data, series: many }, paint);
    const named = drawn.filter((d) => d.text.startsWith('Series')).length;
    expect(named).toBeGreaterThan(0);
    expect(drawn.map((d) => d.text)).toContain(`+${9 - named}`);
    for (const text of drawn) expect(text.right, text.text).toBeLessThanOrEqual(260);
  });

  it('puts a legend on the right beside the plot, as many entries as fit', () => {
    const legend = (height: number, width = 400) => {
      const { ctx, drawn } = recordingContext();
      const many = Array.from({ length: 9 }, (_, i) => ({ name: `Series ${i + 1}`, values: [100, 40, 20], color: '#4285f4' }));
      drawChart(ctx, { x: 0, y: 0, w: width, h: height }, { ...chart('column'), legend: 'right', width, height }, { ...data, series: many }, paint);
      return { names: drawn.filter((d) => d.text.startsWith('Series')), rest: drawn.filter((d) => /^(\+|€)/.test(d.text)) };
    };
    const all = legend(320);
    expect(all.names).toHaveLength(9);
    // In a column of its own, right of the axis labels, each on its own line.
    expect(new Set(all.names.map((d) => d.left)).size).toBe(1);
    expect(new Set(all.names.map((d) => d.y)).size).toBe(9);
    for (const label of all.rest) expect(label.right).toBeLessThan(all.names[0]!.left);
    const few = legend(130);
    expect(few.names.length).toBeLessThan(9);
    expect(few.rest.map((d) => d.text)).toContain(`+${9 - few.names.length}`);
    // Too narrow for a legend: the plot keeps the room.
    expect(legend(320, 60).names).toHaveLength(0);
  });

  it('draws a scatter chart on its own x values, or by number without them', () => {
    const texts = (x?: (number | null)[]) => {
      const { ctx, drawn } = recordingContext();
      drawChart(ctx, { x: 0, y: 0, w: 400, h: 240 }, { ...chart('scatter'), width: 400, height: 240 }, { categories: [], series: [{ ...data.series[0]!, ...(x ? { x } : {}) }] } as ChartData, paint);
      return drawn.map((d) => d.text);
    };
    expect(texts([10, 20, null])).toContain('€20');
    expect(texts()).toContain('€3');
  });

  it('gives every slice of a big pie its own colour', () => {
    const colours = Array.from({ length: 50 }, (_, i) => sliceColor(i));
    expect(new Set(colours).size).toBe(50);
    for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('leaves out percentages a small pie has no room for', () => {
    const shares = (height: number) => {
      const { ctx, drawn } = recordingContext();
      const year: ChartData = { categories: [...'ABCDEFGHIJ'], series: [{ name: 'Sales', values: Array(10).fill(1), color: '#4285f4' }] };
      drawChart(ctx, { x: 0, y: 0, w: 400, h: height }, { ...chart('pie'), width: 400, height }, year, paint);
      return drawn.filter((d) => d.text === '10%').length;
    };
    expect(shares(90)).toBe(0);
    expect(shares(320)).toBe(10);
  });

  it('titles a pie with the column it shows, unless it has a title or the column no name', () => {
    const pie = { ...chart('pie'), series: [{ name: 'C1', values: 'C2:C4' }] };
    expect(automaticTitle(pie, data)).toBe('Revenue');
    expect(automaticTitle(chart('pie'), data)).toBeUndefined();
    expect(automaticTitle({ ...pie, type: 'column' }, data)).toBeUndefined();
    const { ctx, drawn } = recordingContext();
    drawChart(ctx, { x: 0, y: 0, w: 300, h: 200 }, { ...pie, title: 'Sales' }, data, paint);
    expect(drawn.map((d) => d.text)).toContain('Sales');
    expect(drawn.map((d) => d.text)).not.toContain('Revenue');
  });
});
