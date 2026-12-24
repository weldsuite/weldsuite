import { describe, expect, it } from 'vitest';
import {
  CHART_HEIGHTS,
  CHART_WIDTHS,
  GRID_COLUMNS,
  arrange,
  growsLeft,
  insertCopy,
  moveChart,
  placeCharts,
  placesFor,
  resizeChart,
  sameLayout,
  toStoredLayout,
  type ChartBox,
} from './chart-layout';

/** The rows as text: `a6 b6 | c12`, with `^` after a tall row. */
function rows(boxes: ChartBox[]): string {
  const byRow = new Map<number, ChartBox[]>();
  for (const box of boxes) byRow.set(box.y, [...(byRow.get(box.y) ?? []), box]);
  return [...byRow.values()].map((row) => row.map((box) => `${box.id}${box.w}`).join(' ') + (row[0]!.h === 8 ? '^' : '')).join(' | ');
}
const charts = (text: string, h = 6) => arrange(text.split(' ').map((part) => ({ id: part[0]!, w: Number(part.slice(1)), h })));
/** What the API stores for a chart nobody has positioned. */
const NEW = { x: 0, y: 0, w: 6, h: 4 };
const saved = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, minW: 3, minH: 4 });

/** What must hold for any layout: set sizes only, full rows without gaps, one height per row. */
function expectTidy(boxes: ChartBox[]) {
  let y = 0;
  const pending = [...boxes];
  while (pending.length > 0) {
    const row = pending.filter((box) => box.y === y);
    expect(row.length).toBeGreaterThan(0);
    let x = 0;
    for (const box of row) {
      expect(box.x).toBe(x);
      expect(CHART_WIDTHS).toContain(box.w);
      expect(CHART_HEIGHTS).toContain(box.h);
      expect(box.h).toBe(row[0]!.h);
      x += box.w;
    }
    pending.splice(0, row.length);
    if (pending.length > 0) expect(x).toBe(GRID_COLUMNS);
    else expect(x).toBeLessThanOrEqual(GRID_COLUMNS);
    y += row[0]!.h;
  }
}

describe('placeCharts', () => {
  it('lays charts nobody positioned out two to a row', () => {
    expect(rows(placeCharts(['a', 'b', 'c'].map((id) => ({ id, layout: NEW }))))).toBe('a6 b6 | c6');
  });

  it('puts a new chart after the positioned ones, in the room that is left', () => {
    const wide = { id: 'a', layout: saved(0, 0, 8, 6) };
    expect(rows(placeCharts([{ id: 'n', layout: NEW }, wide]))).toBe('a8 n4');
  });

  it('brings a free-form layout back to rows and set sizes', () => {
    const boxes = placeCharts([
      { id: 'a', layout: saved(7, 0, 5, 11) },
      { id: 'b', layout: saved(2, 3, 3, 4) },
      { id: 'c', layout: saved(1, 20, 11, 7) },
    ]);
    expectTidy(boxes);
    expect(boxes.map((box) => box.id)).toEqual(['a', 'b', 'c']);
  });

  it('reads back a layout it stored', () => {
    const boxes = charts('a4 b8 c12 d6', 8);
    expect(sameLayout(placeCharts(boxes.map((box) => ({ id: box.id, layout: toStoredLayout(box) }))), boxes)).toBe(true);
  });
});

describe('moveChart', () => {
  it('moves along the row', () => {
    expect(rows(moveChart(charts('a4 b8'), 'a', 'right'))).toBe('b8 a4');
    expect(rows(moveChart(charts('a4 b8'), 'b', 'left'))).toBe('b8 a4');
  });

  it('moves to the row above or below, and takes its height', () => {
    const boxes = [...charts('a6 b6', 8), ...charts('c6 d6').map((box) => ({ ...box, y: 8 }))];
    expect(rows(moveChart(boxes, 'd', 'up'))).toBe('a6 d6^ | b6 c6^');
    expect(rows(moveChart(boxes, 'a', 'down'))).toBe('b6 c6^ | a6 d6');
  });

  it('stays put at the edges', () => {
    const boxes = charts('a6 b6 c12');
    for (const [id, direction] of [['a', 'left'], ['a', 'up'], ['b', 'right'], ['c', 'right'], ['c', 'down']] as const) {
      expect(sameLayout(moveChart(boxes, id, direction), boxes)).toBe(true);
    }
  });
});

describe('insertCopy', () => {
  it('puts the copy after the chart, in the room there is', () => {
    expect(rows(insertCopy(charts('a6'), 'a', 'x'))).toBe('a6 x6');
    expect(rows(insertCopy(charts('a8'), 'a', 'x'))).toBe('a8 x4');
    expect(rows(insertCopy(charts('a6 b6', 8), 'a', 'x'))).toBe('a6 x6^ | b6^');
  });
});

describe('resizeChart', () => {
  it('gives the chart beside it the rest of the row', () => {
    expect(rows(resizeChart(charts('a6 b6'), 'a', { w: 8, h: 6 }))).toBe('a8 b4');
    expect(rows(resizeChart(charts('a6 b6'), 'b', { w: 8, h: 6 }))).toBe('a4 b8');
    expect(rows(resizeChart(charts('a4 b4 c4'), 'a', { w: 6, h: 6 }))).toBe('a6 b6 | c4');
    expect(rows(resizeChart(charts('a4 b4 c4'), 'c', { w: 6, h: 6 }))).toBe('a6 c6 | b4');
    expect(rows(resizeChart(charts('a4 b4 c4'), 'b', { w: 6, h: 6 }))).toBe('a4 b8 | c4');
  });

  it('makes room for the next chart when a full-width one gets smaller', () => {
    expect(rows(resizeChart(charts('a12 b12'), 'a', { w: 6, h: 6 }))).toBe('a6 b6');
    expect(rows(resizeChart(charts('a12'), 'a', { w: 6, h: 6 }))).toBe('a6');
  });

  it('takes the row to itself at full width', () => {
    expect(rows(resizeChart(charts('a6 b6'), 'a', { w: 12, h: 6 }))).toBe('a12 | b6');
    expect(rows(resizeChart(charts('a6 b6'), 'b', { w: 12, h: 6 }))).toBe('b12 | a6');
  });

  it('snaps to the set sizes, and changes the height of the whole row', () => {
    expect(rows(resizeChart(charts('a6 b6'), 'a', { w: 1, h: 40 }))).toBe('a4 b8^');
  });
});

it('stays tidy whatever is done to it', () => {
  const start = charts('a6 b6 c12 d4 e4 f4 g8 h6');
  expectTidy(start);
  for (const { id } of start) {
    for (const place of placesFor(start, id)) expectTidy(place);
    for (const direction of ['left', 'right', 'up', 'down'] as const) expectTidy(moveChart(start, id, direction));
    for (const w of CHART_WIDTHS) {
      for (const h of CHART_HEIGHTS) {
        const boxes = resizeChart(start, id, { w, h });
        expectTidy(boxes);
        const [was, is] = [start, boxes].map((layout) => layout.find((box) => box.id === id)!);
        // The chart gets the size it was given; `e` is between two others.
        expect(is).toMatchObject({ w: id === 'e' && w > 4 ? 8 : w, h, y: was!.y });
        // The edge it does not grow at stays where it was.
        if (growsLeft(was!)) expect(is!.x + is!.w).toBe(GRID_COLUMNS);
        else expect(is!.x).toBe(was!.x);
      }
    }
  }
});
