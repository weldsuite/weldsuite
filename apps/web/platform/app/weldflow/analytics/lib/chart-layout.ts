/**
 * Where a report's charts sit. A report is a list of charts that fills rows of
 * twelve columns from the top left, so a chart is always in a row: every row
 * but the last is full, and the charts of a row are equally high. Charts come
 * in a few set sizes.
 *
 * The result is stored per chart (`analytics_charts.layout`), in the units a
 * project's report page draws too.
 */

export const GRID_COLUMNS = 12;
export const GRID_ROW_HEIGHT = 54;
export const GRID_GAP = 16;

/** A third, half, two thirds or all of the page. */
export const CHART_WIDTHS = [4, 6, 8, 12] as const;
/** Normal and tall, in grid rows. */
export const CHART_HEIGHTS = [6, 8] as const;

const SMALLEST_WIDTH = CHART_WIDTHS[0];
/** The size of a chart nobody has positioned. */
const NEW_CHART = { w: 6, h: 6 };

export interface StoredChartLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

interface ChartSize {
  id: string;
  w: number;
  h: number;
}

export interface ChartBox extends ChartSize {
  x: number;
  y: number;
}

export type MoveDirection = 'left' | 'right' | 'up' | 'down';

/** The set size closest to `value`; the larger one when it is halfway. */
export function closestSize(sizes: readonly number[], value: number): number {
  return sizes.reduce((best, size) => (Math.abs(size - value) <= Math.abs(best - value) ? size : best));
}

const inReadingOrder = <T extends { x: number; y: number }>(boxes: readonly T[]): T[] =>
  [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);

const columnsOf = (row: readonly ChartSize[]) => row.reduce((sum, chart) => sum + chart.w, 0);

/**
 * Puts the charts in rows, in order. A chart that is too wide for what is left
 * of a row is narrowed to fit; one that would leave a sliver is widened. Every
 * width that gives is a set one. A row is as high as its first chart, leaving
 * out `movedId`, a chart that was just moved there.
 */
export function arrange(charts: readonly ChartSize[], movedId?: string): ChartBox[] {
  const rows: ChartSize[][] = [];
  for (const chart of charts) {
    const row = rows.at(-1);
    const free = row ? GRID_COLUMNS - columnsOf(row) : 0;
    if (!row || free === 0) {
      rows.push([{ ...chart }]);
      continue;
    }
    const left = free - chart.w;
    row.push({ ...chart, w: left < SMALLEST_WIDTH ? free : chart.w });
  }

  let y = 0;
  return rows.flatMap((row) => {
    const h = (row.find((chart) => chart.id !== movedId) ?? row[0]!).h;
    let x = 0;
    const boxes = row.map(({ id, w }) => {
      const box = { id, x, y, w, h };
      x += w;
      return box;
    });
    y += h;
    return boxes;
  });
}

/**
 * The position of every chart. The API gives each new chart the same top-left
 * spot, without the minimum size a saved layout carries: those follow the
 * charts that were positioned. Free-form positions fall into rows.
 */
export function placeCharts(charts: ReadonlyArray<{ id: string; layout?: StoredChartLayout | null }>): ChartBox[] {
  const positioned: ChartBox[] = [];
  const added: ChartSize[] = [];
  for (const { id, layout } of charts) {
    if (layout?.minW === undefined) added.push({ id, ...NEW_CHART });
    else positioned.push({ id, x: layout.x, y: layout.y, w: closestSize(CHART_WIDTHS, layout.w), h: closestSize(CHART_HEIGHTS, layout.h) });
  }
  return arrange([...inReadingOrder(positioned), ...added]);
}

/** Every place a chart can be moved to: before each of the others, and last. */
export function placesFor(boxes: readonly ChartBox[], id: string): ChartBox[][] {
  const chart = boxes.find((box) => box.id === id);
  if (!chart) return [];
  const others = boxes.filter((box) => box.id !== id);
  return Array.from({ length: boxes.length }, (_, index) => arrange(others.toSpliced(index, 0, chart), id));
}

/** Moves a chart one place along its row, or into the row above or below. */
export function moveChart(boxes: readonly ChartBox[], id: string, direction: MoveDirection): ChartBox[] {
  const chart = boxes.find((box) => box.id === id);
  if (!chart) return [...boxes];
  const row = boxes.filter((box) => box.y === chart.y);
  const position = row.indexOf(chart);
  let neighbour: ChartBox | undefined;
  if (direction === 'left') neighbour = row[position - 1];
  else if (direction === 'right') neighbour = row[position + 1];
  else {
    // The chart in the next row over that is above or below this one's left side.
    const y = direction === 'up' ? boxes.findLast((box) => box.y < chart.y)?.y : boxes.find((box) => box.y > chart.y)?.y;
    neighbour = boxes.findLast((box) => box.y === y && box.x <= chart.x);
  }
  if (!neighbour) return [...boxes];
  const others = boxes.filter((box) => box.id !== id);
  const index = others.indexOf(neighbour) + (direction === 'left' || direction === 'up' ? 0 : 1);
  return arrange(others.toSpliced(index, 0, chart), id);
}

/** Puts a copy of a chart right after it, at the same size. */
export function insertCopy(boxes: readonly ChartBox[], id: string, copyId: string): ChartBox[] {
  const others = boxes.filter((box) => box.id !== copyId);
  return arrange(others.flatMap((box) => (box.id === id ? [box, { ...box, id: copyId }] : [box])));
}

/** The last chart of a full row grows and shrinks to the left, where the chart beside it is; every other one to the right. */
export const growsLeft = (box: ChartBox) => box.x > 0 && box.x + box.w === GRID_COLUMNS;

/**
 * Gives a chart another set size. It stays in its row, and so does the edge it
 * does not grow at. The chart beside it takes what is left of the row; one that
 * no longer fits goes to the next row. The whole row gets the new height.
 *
 * Between two others a chart can only have what the last one takes: two thirds.
 */
export function resizeChart(boxes: readonly ChartBox[], id: string, size: { w: number; h: number }): ChartBox[] {
  const chart = boxes.find((box) => box.id === id);
  if (!chart) return [...boxes];
  const w = closestSize(CHART_WIDTHS, size.w);
  const h = closestSize(CHART_HEIGHTS, size.h);
  const row = boxes.filter((box) => box.y === chart.y).map((box) => ({ ...box, h }));
  const position = row.findIndex((box) => box.id === id);
  const before = row.slice(0, position);
  const after = row.slice(position + 1);
  if (w !== chart.w) {
    if (growsLeft(chart)) {
      let beside = before.at(-1);
      while (beside && GRID_COLUMNS - w - beside.x < SMALLEST_WIDTH) {
        after.unshift(before.pop()!);
        beside = before.at(-1);
      }
      if (beside) beside.w = GRID_COLUMNS - w - beside.x;
    } else if (position === 0 && after[0] && w < GRID_COLUMNS) {
      after[0].w = GRID_COLUMNS - w;
    }
  }
  const start = boxes.findIndex((box) => box.y === chart.y);
  return arrange([...boxes.slice(0, start), ...before, { ...chart, w, h }, ...after, ...boxes.slice(start + row.length)]);
}

/** The next set size up or down, or the same one at either end. */
export function stepSize(sizes: readonly number[], current: number, step: 1 | -1): number {
  return sizes[sizes.indexOf(current) + step] ?? current;
}

export function sameLayout(a: readonly ChartBox[], b: readonly ChartBox[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((box) => [box.id, box]));
  return a.every((box) => {
    const other = byId.get(box.id);
    return other !== undefined && other.x === box.x && other.y === box.y && other.w === box.w && other.h === box.h;
  });
}

export function toStoredLayout({ x, y, w, h }: ChartBox): StoredChartLayout {
  return { x, y, w, h, minW: SMALLEST_WIDTH, minH: CHART_HEIGHTS[0] };
}
