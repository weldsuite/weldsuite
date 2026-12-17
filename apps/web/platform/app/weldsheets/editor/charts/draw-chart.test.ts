import { describe, expect, it } from 'vitest';
import type { Chart, ChartData } from '@weldsuite/sheets-engine';
import { drawChart, type ChartPaint } from './draw-chart';

interface Drawn {
  text: string;
  left: number;
  right: number;
}

/** A canvas context that records each text's horizontal extent (6.5px a character). */
function recordingContext() {
  const drawn: Drawn[] = [];
  const state = { textAlign: 'start' as CanvasTextAlign };
  const ctx = new Proxy(state as Record<string | symbol, unknown>, {
    get(target, prop) {
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 6.5 });
      if (prop === 'fillText') {
        return (text: string, x: number) => {
          const width = text.length * 6.5;
          const align = target.textAlign;
          const left = align === 'center' ? x - width / 2 : align === 'right' || align === 'end' ? x - width : x;
          drawn.push({ text, left, right: left + width });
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
});
