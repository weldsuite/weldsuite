import { CHART_HEIGHTS, CHART_WIDTHS, GRID_COLUMNS, GRID_GAP, GRID_ROW_HEIGHT, closestSize, type ChartBox } from './chart-layout';

/** In pixels, from the grid's top left corner. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The chart that follows the pointer. */
export type Gesture =
  | ({ kind: 'move'; id: string } & Rect)
  /** `side` is the one the pointer drags; the opposite one stays where it is. */
  | { kind: 'resize'; id: string; side: 'left' | 'right'; width: number; height: number };

export const heightOf = (rows: number) => rows * GRID_ROW_HEIGHT + (rows - 1) * GRID_GAP;
export const columnWidth = (gridWidth: number) => (gridWidth + GRID_GAP) / GRID_COLUMNS;

export function toRect(box: ChartBox, gridWidth: number): Rect {
  const column = columnWidth(gridWidth);
  return {
    left: box.x * column,
    top: box.y * (GRID_ROW_HEIGHT + GRID_GAP),
    width: box.w * column - GRID_GAP,
    height: heightOf(box.h),
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * The set size for a chart that is dragged to `width` pixels. Next to two
 * thirds there is room for a third at most, so past that it is soon all of the page.
 */
export function widthInColumns(width: number, gridWidth: number): number {
  const columns = (width + GRID_GAP) / columnWidth(gridWidth);
  return columns >= 9 ? GRID_COLUMNS : closestSize(CHART_WIDTHS, columns);
}

/**
 * Where every chart is drawn. A moved chart is under the pointer. A resized one
 * has the size the pointer gives it, as far as the charts beside it can make
 * room: no chart gets smaller than the smallest set size, and none goes over
 * another. They share its height, and the rows below move along.
 */
export function chartRects(boxes: readonly ChartBox[], gridWidth: number, gesture: Gesture | null): Map<string, Rect> {
  const rects = new Map(boxes.map((box) => [box.id, toRect(box, gridWidth)]));
  const box = boxes.find(({ id }) => id === gesture?.id);
  if (!gesture || !box) return rects;
  if (gesture.kind === 'move') {
    const { left, top, width, height } = gesture;
    return rects.set(box.id, { left, top, width, height });
  }

  const own = rects.get(box.id)!;
  const height = clamp(gesture.height, heightOf(CHART_HEIGHTS[0]), heightOf(CHART_HEIGHTS.at(-1)!));
  const taller = height - own.height;
  for (const other of boxes) {
    const rect = rects.get(other.id)!;
    if (other.y === box.y) rect.height = height;
    else if (other.y > box.y) rect.top += taller;
  }

  const smallest = CHART_WIDTHS[0] * columnWidth(gridWidth) - GRID_GAP;
  const row = boxes.filter(({ y }) => y === box.y);
  const position = row.indexOf(box);
  if (gesture.side === 'left') {
    const before = rects.get(row[position - 1]?.id ?? '');
    const right = own.left + own.width;
    own.width = clamp(gesture.width, smallest, right - (before ? before.left + smallest + GRID_GAP : 0));
    own.left = right - own.width;
    if (before) before.width = own.left - GRID_GAP - before.left;
    return rects;
  }
  const others = row.length - position - 1;
  own.width = clamp(gesture.width, smallest, gridWidth - own.left - others * (smallest + GRID_GAP));
  const after = rects.get(row[position + 1]?.id ?? '');
  if (after) {
    const end = after.left + after.width;
    after.left = own.left + own.width + GRID_GAP;
    after.width = Math.max(smallest, end - after.left);
  }
  return rects;
}
