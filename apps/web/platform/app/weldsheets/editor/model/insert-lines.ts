import { mapChartFormulas, rewriteRefs, type CellPatch, type Op, type Range, type RefToken } from '@weldsuite/sheets-engine';
import { HEADER_SCAN, currentRegion, hasHeaderRow } from './rules';
import type { SheetController } from './sheet-controller';
import { isTotalRow, totalledFrom } from './totals';

/**
 * What new rows and columns take over from the ones next to them, as in
 * Google Sheets: a row put in above the total looks and behaves like the
 * other rows of the table, and is counted in the total.
 */

export type Axis = 'row' | 'col';

/** A row with the titles of a table (or of the sheet): the rows under it are not like it. */
function isTitleRow(ctl: SheetController, row: number, used: Range): boolean {
  if (row < ctl.sheet.freeze.rows) return true;
  const blankAbove = row === 0 || !hasContent(ctl, row - 1, used);
  return blankAbove && hasHeaderRow(ctl, { ...used, r1: row, r2: Math.min(used.r2, row + HEADER_SCAN) });
}

function hasContent(ctl: SheetController, row: number, used: Range): boolean {
  for (let col = used.c1; col <= used.c2; col++) if (ctl.engine.getValue(ctl.activeSheetId, row, col) !== null) return true;
  return false;
}

/**
 * The row or column new ones between `at - 1` and `at` are made like (before
 * they are there); null for none. The one they were added from, but a row of
 * the table rather than its titles or its total.
 */
export function modelLine(ctl: SheetController, axis: Axis, at: number, where: 'before' | 'after'): number | null {
  const own = where === 'before' ? at : at - 1;
  const used = ctl.engine.usedRange(ctl.activeSheetId);
  if (axis === 'col' || !used) return own;
  const isRecord = (row: number) =>
    row >= used.r1 && row <= used.r2 && hasContent(ctl, row, used) && !isTotalRow(ctl, row, used.c1, used.c2) && !isTitleRow(ctl, row, used);
  if (isRecord(own)) return own;
  const other = where === 'before' ? at - 1 : at;
  const special = own >= 0 && (isTotalRow(ctl, own, used.c1, used.c2) || isTitleRow(ctl, own, used));
  if (special) return isRecord(other) ? other : null;
  return own;
}

/**
 * The follow-up of adding `count` rows or columns at `at` (they are there
 * now): they get the formatting and the rules (drop-down lists, conditional
 * formats, the filter) of `model`, numbered as before the insert.
 */
export function likeNeighbour(ctl: SheetController, axis: Axis, at: number, count: number, model: number): Op[] {
  const { sheet, activeSheetId: sheetId } = ctl;
  const from = model < at ? model : model + count;
  const added = Array.from({ length: count }, (_, i) => at + i);
  const cells: [number, number, string | null][] = [];
  const line = axis === 'row' ? { r1: from, r2: from, c1: 0, c2: sheet.colCount - 1 } : { r1: 0, r2: sheet.rowCount - 1, c1: from, c2: from };
  sheet.cells.forEachInRange(line, (row, col, cell) => {
    if (cell.s === undefined) return;
    for (const i of added) cells.push(axis === 'row' ? [i, col, cell.s] : [row, i, cell.s]);
  });
  const own = (axis === 'row' ? sheet.rows : sheet.cols).styles.get(from);
  const lines: [number, string][] = own === undefined ? [] : added.map((i) => [i, own]);
  const ops: Op[] = [];
  if (cells.length || lines.length) ops.push({ type: 'setStyles', sheetId, cells, ...(axis === 'row' ? { rows: lines } : { cols: lines }) });
  if (axis === 'col') return ops;

  /** `ranges` with the new rows in them, when they stop right at the model row; null when nothing changes. */
  const grown = (ranges: Range[]): Range[] | null => {
    let changed = false;
    const extra: Range[] = [];
    const out = ranges.map((r) => {
      if (from < at && r.r1 <= from && r.r2 === at - 1) {
        changed = true;
        return { ...r, r2: at + count - 1 };
      }
      // Above a range's first row they come as a range of their own: relative references in a rule are read from the first cell of its first range.
      if (from > at && r.r1 === at + count && r.r2 >= from) extra.push({ ...r, r1: at, r2: at + count - 1 });
      return r;
    });
    return changed || extra.length ? [...out, ...extra] : null;
  };
  const formats = sheet.conditionalFormats.flatMap((cf) => {
    const ranges = grown(cf.ranges);
    return ranges ? [{ ...cf, ranges }] : [];
  });
  const validations = sheet.validations.flatMap((dv) => {
    const ranges = grown(dv.ranges);
    return ranges ? [{ ...dv, ranges }] : [];
  });
  if (formats.length) ops.push({ type: 'patchConditionalFormats', sheetId, set: formats });
  if (validations.length) ops.push({ type: 'patchValidations', sheetId, set: validations });
  const { filter } = sheet;
  if (filter && from < at && filter.range.r1 < from && filter.range.r2 === at - 1) {
    ops.push({ type: 'setFilter', sheetId, filter: { ...filter, range: { ...filter.range, r2: at + count - 1 } } });
  }
  return ops;
}

/**
 * Rows added between the last row of a table and its total: the total, and
 * whatever else reads the table down to that last row (formulas on any
 * sheet, named ranges, charts, pivot tables), reads the new ones too. Not a
 * running total in that last row: it reads down to its own row, and goes on
 * doing so.
 */
export function countedIn(ctl: SheetController, at: number, count: number): Op[] {
  const used = ctl.engine.usedRange(ctl.activeSheetId);
  const total = at + count;
  if (!used || total > used.r2) return [];
  const last = at - 1;
  const first = totalledFrom(ctl, total, last, used.c1, used.c2);
  if (first === null) return [];
  const { workbook } = ctl.engine;
  const name = ctl.sheet.name.toLowerCase();
  const follow = (formula: string, host: string, stops?: (ref: RefToken) => boolean) =>
    rewriteRefs(formula, (ref) => {
      const reads = (ref.sheet ?? host).toLowerCase() === name && ref.kind === 'range' && ref.r2 === last && ref.r1 <= first;
      return reads && !stops?.(ref) ? { ...ref, r2: last + count } : undefined;
    });
  /** Whether a column's cell in the last row reads its own table "so far": `SUM(D$2:D5)` in row 5, but not `D5/SUM(D$2:D$5)`. */
  const soFar = (col: number) => (ref: RefToken) => {
    if (ref.absR2) return false;
    const table = currentRegion(ctl, last, col);
    return ref.c1 >= table.c1 && ref.c2 <= table.c2;
  };
  const ops: Op[] = [];
  for (const sheet of workbook.sheets) {
    const cells: CellPatch[] = [];
    sheet.cells.forEach((row, col, cell) => {
      if (cell.f === undefined) return;
      const f = follow(cell.f, sheet.name, sheet.id === ctl.activeSheetId && row === last ? soFar(col) : undefined);
      if (f !== cell.f) cells.push([row, col, { f }]);
    });
    if (cells.length) ops.push({ type: 'setCells', sheetId: sheet.id, cells });
    const charts = sheet.charts.flatMap((chart) => {
      const next = mapChartFormulas(chart, (f) => follow(f, sheet.name));
      return JSON.stringify(next) === JSON.stringify(chart) ? [] : [next];
    });
    if (charts.length) ops.push({ type: 'patchCharts', sheetId: sheet.id, set: charts });
  }
  const names = workbook.names.flatMap((n) => {
    const formula = follow(n.formula, '');
    return formula === n.formula ? [] : [{ ...n, formula }];
  });
  if (names.length) ops.push({ type: 'patchNames', set: names });
  return ops;
}
