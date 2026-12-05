/**
 * Tables on a slide, for editing: where each cell is, which cell a point is
 * on, and the laid-out text of a cell (so the caret, the selection and the
 * up and down keys work in a cell as they do in a shape). The table is laid
 * out the way the slide's display list lays it out (header row look, level
 * styles of the element), with the same engine functions.
 *
 * A table element's table has the element's id; its cells are stories
 * `cell:<element>:<row id>:<column id>`.
 */

import {
  cellContentOffset,
  cellHeight,
  cellKey,
  cellOf,
  layoutTable,
  type CellLayout,
  type CellLayouter,
  type CellRef,
  type TableData,
  type TableLayout,
  type TextMeasurer,
} from '@weldsuite/docs-engine';
import {
  colorContext,
  layoutStoryParagraphs,
  levelStyles,
  ownerChain,
  textStyleKit,
  type ElementNode,
  type Presentation,
  type TextBoxLayout,
} from '@weldsuite/slides-engine';

/** A table laid out, with where each row starts. */
export interface TableGeometry {
  layout: TableLayout;
  /** Top of each row, from the element's top. */
  rowY: number[];
  /** What the table takes up. */
  width: number;
  height: number;
}

/** A cell that is drawn (not one a merge covers), in the element's own frame. */
export interface CellBox {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  story: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cell: CellLayout;
}

export function tableGeometry(p: Presentation, el: ElementNode, measurer: TextMeasurer): TableGeometry | null {
  if (el.type !== 'table') return null;
  const data = p.text.tables.get(el.id);
  if (!data) return null;
  const colors = colorContext(p, el.owner);
  const theme = ownerChain(p, el.owner).theme;
  const base = levelStyles(p, el);
  const body = textStyleKit(p.text, base, colors, theme);
  const header = textStyleKit(
    p.text,
    base.map((l) => ({ ...l, text: { ...l.text, bold: true }, color: { scheme: 'lt1' as const } })),
    colors,
    theme,
  );
  const headerRows = data.rows[0]?.header === false ? 0 : 1;
  const rowIndex = new Map(data.rows.map((r, i) => [r.id, i]));
  const env = { measurer, slideNumber: p.slideNumber(el.owner) };
  const layouter: CellLayouter = {
    layoutStory: (storyId, width) => {
      const story = p.text.story(storyId);
      if (!story) return { paragraphs: [], height: 0 };
      const kit = (rowIndex.get(storyId.split(':')[2] ?? '') ?? 1) < headerRows ? header : body;
      const { paragraphs, height } = layoutStoryParagraphs({ doc: p.text, story, width, kit, env });
      return { paragraphs: paragraphs.map((pp) => ({ entry: { start: pp.start, end: pp.end, layout: pp.layout, key: '' }, layout: pp.layout, y: pp.y })), height };
    },
  };
  const layout = layoutTable(p.text, el.id, el.w, layouter);
  if (!layout) return null;
  const rowY: number[] = [];
  let y = 0;
  for (const row of layout.rows) {
    rowY.push(y);
    y += row.height;
  }
  return { layout, rowY, width: layout.colWidths.reduce((n, w) => n + w, 0), height: y };
}

/** Every drawn cell in reading order. */
export function cellBoxes(g: TableGeometry): CellBox[] {
  const out: CellBox[] = [];
  for (const row of g.layout.rows) {
    for (const cell of row.cells) {
      out.push({
        row: cell.rowIndex,
        col: cell.colIndex,
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
        story: cell.story,
        x: cell.x,
        y: g.rowY[cell.rowIndex] ?? 0,
        w: cell.width,
        h: cellHeight(g.layout, cell),
        cell,
      });
    }
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col);
}

/** The cell at a point in the element's frame (null outside the table). */
export function cellAtPoint(g: TableGeometry, x: number, y: number): CellBox | null {
  for (const box of cellBoxes(g)) {
    if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) return box;
  }
  return null;
}

/** The drawn cell that shows at (row, col), following merges to the cell that covers it. */
export function cellShowingAt(g: TableGeometry, row: number, col: number): CellBox | null {
  for (const box of cellBoxes(g)) {
    if (row >= box.row && row < box.row + box.rowSpan && col >= box.col && col < box.col + box.colSpan) return box;
  }
  return null;
}

/**
 * A cell's text as a text box layout, in the cell's own frame (the cell's
 * top left is the origin), so `caretRect`, `selectionRects` and
 * `verticalMove` apply to it unchanged.
 */
export function cellTextLayout(g: TableGeometry, box: CellBox): TextBoxLayout {
  const { cell } = box;
  const offset = cellContentOffset(g.layout, cell);
  return {
    story: cell.story,
    area: { x: cell.padding, y: offset, w: Math.max(1, cell.width - 2 * cell.padding), h: Math.max(1, cell.contentHeight) },
    paragraphs: cell.paragraphs.map((pp) => ({ start: pp.entry.start, end: pp.entry.end, level: 0, layout: pp.layout, x: cell.padding, y: offset + pp.y, column: 0 })),
    height: cell.contentHeight,
    fontScale: 1,
    lineReduction: 0,
    overflow: false,
    rotate: 0,
    empty: cell.paragraphs.length === 0,
  };
}

/** The cell a story is, with the table's data; null for any other story. */
export function cellOfStory(p: Presentation, story: string): CellRef | null {
  return cellOf(p.text, story);
}

/** The table's data (rows, columns, cell formatting) for an element. */
export function tableDataOf(p: Presentation, elementId: string): TableData | undefined {
  return p.text.tables.get(elementId);
}

/** A rectangle of cells (row and column indexes, both ends included). */
export interface CellRange {
  table: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** The range normalised so its first corner is the top left. */
export function normalizeRange(r: CellRange): CellRange {
  return { table: r.table, r1: Math.min(r.r1, r.r2), c1: Math.min(r.c1, r.c2), r2: Math.max(r.r1, r.r2), c2: Math.max(r.c1, r.c2) };
}

/** Whether a range covers more than one cell. */
export function isMultiCell(r: CellRange): boolean {
  const n = normalizeRange(r);
  return n.r1 !== n.r2 || n.c1 !== n.c2;
}

/** The formatting of the first cell of a range, to show in the panel. */
export function firstCellProps(data: TableData, r: CellRange): NonNullable<TableData['cells']>[string] {
  const n = normalizeRange(r);
  const row = data.rows[n.r1];
  const col = data.cols[n.c1];
  return (row && col && data.cells?.[cellKey(row.id, col.id)]) || {};
}
