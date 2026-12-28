import {
  OBJECT,
  PARA,
  cellKey,
  cellOf,
  cellStoryAt,
  cellStoryId,
  coverMerges,
  findTable,
  type CellRect,
  type Content,
  type DocModel,
  type DocSelection,
  type ObjectData,
} from '@weldsuite/docs-engine';

/**
 * Cells of one table selected together, from the cell a drag started in to the
 * one it is over. Kept by row and column id, so it holds when someone else
 * adds a row or column.
 */
export interface CellRange {
  table: string;
  from: { row: string; col: string };
  to: { row: string; col: string };
}

/** The table cell of `table` that `story` is, or lies in (a table inside that cell). */
function cellIn(doc: DocModel, table: string, story: string): { row: string; col: string } | null {
  for (let at: string | undefined = story; at; ) {
    const cell = cellOf(doc, at);
    if (!cell) return null;
    if (cell.tableId === table) return { row: cell.rowId, col: cell.colId };
    at = findTable(doc, cell.tableId)?.story;
  }
  return null;
}

/** The range from the cell with story `from` to the one `to` is in; null when that is not another cell of its table. */
export function cellRangeBetween(doc: DocModel, from: string, to: string): CellRange | null {
  const start = cellOf(doc, from);
  const end = start && cellIn(doc, start.tableId, to);
  if (!start || !end || (end.row === start.rowId && end.col === start.colId)) return null;
  return { table: start.tableId, from: { row: start.rowId, col: start.colId }, to: end };
}

/** The rectangle a range covers, merged cells whole; null once its table, or a row or column of it, is gone. */
export function rangeRect(doc: DocModel, range: CellRange): CellRect | null {
  const t = doc.tables.get(range.table);
  if (!t) return null;
  const rows = [range.from.row, range.to.row].map((id) => t.rows.findIndex((r) => r.id === id));
  const cols = [range.from.col, range.to.col].map((id) => t.cols.findIndex((c) => c.id === id));
  if (Math.min(...rows, ...cols) < 0) return null;
  return coverMerges(t, { top: Math.min(...rows), left: Math.min(...cols), bottom: Math.max(...rows), right: Math.max(...cols) });
}

/** The stories of the cells that show in a rectangle, in reading order. */
export function cellStories(doc: DocModel, table: string, rect: CellRect): string[] {
  const out = new Set<string>();
  for (let r = rect.top; r <= rect.bottom; r++) {
    for (let c = rect.left; c <= rect.right; c++) {
      const story = cellStoryAt(doc, table, r, c);
      if (story && doc.stories.has(story)) out.add(story);
    }
  }
  return [...out];
}

/** Everything in a cell, selected. */
export function wholeCell(doc: DocModel, story: string): DocSelection {
  return { story, anchor: 0, head: doc.stories.get(story)!.length - 1 };
}

/** The cells of a rectangle as a table of their own, for the clipboard. */
export function cellsContent(doc: DocModel, table: string, rect: CellRect): Content | null {
  const at = findTable(doc, table);
  if (!at) return null;
  const all = doc.extract(at.story, at.pos, at.pos + 1);
  const data = all.tables?.[table];
  if (!data) return null;
  const rows = data.rows.slice(rect.top, rect.bottom + 1);
  const cols = data.cols.slice(rect.left, rect.right + 1);
  const cells: NonNullable<typeof data.cells> = {};
  const tables: NonNullable<Content['tables']> = {};
  const stories: NonNullable<Content['stories']> = {};
  // What is in a kept cell comes along: its text, and the tables and notes in it.
  const keep = (id: string) => {
    const story = all.stories?.[id];
    if (!story) return;
    stories[id] = story;
    for (const [, object] of story.objects ?? []) {
      const inner = object as ObjectData;
      if (inner.kind === 'table' && all.tables?.[inner.id]) tables[inner.id] = all.tables[inner.id]!;
      for (const owned of doc.ownedStoryIds(inner)) keep(owned);
    }
  };
  for (const row of rows) {
    for (const col of cols) {
      const props = data.cells?.[cellKey(row.id, col.id)];
      if (props) cells[cellKey(row.id, col.id)] = props;
      keep(cellStoryId(table, row.id, col.id));
    }
  }
  tables[table] = { ...data, rows, cols, cells };
  // In a paragraph of its own, so it does not join the text it is pasted into.
  return { text: `${OBJECT}${PARA}`, objects: [[0, { kind: 'table', id: table }]], tables, stories };
}
