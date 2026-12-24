import { describe, expect, it } from 'vitest';
import { CHART_HEIGHTS, GRID_GAP, GRID_ROW_HEIGHT, arrange, closestSize, growsLeft, resizeChart, type ChartBox } from './chart-layout';
import { chartRects, columnWidth, toRect, widthInColumns, type Rect } from './chart-rects';

const GRID = 1184;
const COLUMN = columnWidth(GRID);
const charts = (text: string) => arrange(text.split(' ').map((part) => ({ id: part[0]!, w: Number(part.slice(1)), h: 6 })));

/** What is drawn while a chart is dragged to `width` by `height` pixels, on the set sizes that gives. */
function drawn(start: ChartBox[], id: string, width: number, height: number) {
  const boxes = resizeChart(start, id, {
    w: widthInColumns(width, GRID),
    h: closestSize(CHART_HEIGHTS, (height + GRID_GAP) / (GRID_ROW_HEIGHT + GRID_GAP)),
  });
  const side = growsLeft(start.find((box) => box.id === id)!) ? 'left' : 'right';
  return chartRects(boxes, GRID, { kind: 'resize', id, side, width, height });
}

const furthest = (a: Map<string, Rect>, b: Map<string, Rect>) =>
  Math.max(...[...a].flatMap(([id, rect]) => (['left', 'top', 'width', 'height'] as const).map((key) => Math.abs(rect[key] - b.get(id)![key]))));

/** Every chart is on the page, and at least the gap away from the others. */
function expectApart(rects: Map<string, Rect>) {
  const all = [...rects.values()];
  for (const [index, a] of all.entries()) {
    expect(a.left).toBeGreaterThan(-0.01);
    expect(a.left + a.width).toBeLessThan(GRID + 0.01);
    for (const b of all.slice(index + 1)) {
      const apart = Math.max(b.left - a.left - a.width, a.left - b.left - b.width, b.top - a.top - a.height, a.top - b.top - b.height);
      expect(apart).toBeGreaterThan(GRID_GAP - 0.01);
    }
  }
}

describe('chartRects', () => {
  it('is the layout itself when nothing is dragged', () => {
    const start = charts('a6 b6 c12');
    expect([...chartRects(start, GRID, null).values()]).toEqual(start.map((box) => toRect(box, GRID)));
  });

  it.each(['a6 b6 c12', 'a4 b4 c4 d6 e6', 'a8 b4 c4 d8', 'a12 b12', 'a4 b4', 'a6'])('never draws a chart over another (%s)', (text) => {
    const start = charts(text);
    for (const { id } of start) {
      for (let width = 0; width < GRID + 100; width += 13) {
        for (const height of [300, 404, 450, 500, 544, 700]) expectApart(drawn(start, id, width, height));
      }
    }
  });

  it.each(['a', 'b'])('changes with the pointer, without a jump at the set sizes (%s)', (id) => {
    const start = charts('a6 b6 c12');
    let last = drawn(start, id, 4 * COLUMN, 404);
    // Up to where the chart beside it goes to the next row.
    for (let step = 1; 4 * COLUMN + step + GRID_GAP < 9 * COLUMN; step += 1) {
      const next = drawn(start, id, 4 * COLUMN + step, 404 + step / 4);
      expect(furthest(last, next)).toBeLessThanOrEqual(1.001);
      last = next;
    }
  });

  it('lets the chart beside it give way, and the row below move along', () => {
    const rects = drawn(charts('a6 b6 c12'), 'a', 700, 470);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => rects.get(id)!);
    expect(a).toEqual({ left: 0, top: 0, width: 700, height: 470 });
    expect(b!.left).toBe(700 + GRID_GAP);
    expect(b!.left + b!.width).toBeCloseTo(GRID);
    expect(b!.height).toBe(470);
    expect(c!.top).toBeCloseTo(470 + GRID_GAP);
  });
});
