/**
 * Putting a file WeldSheets read (`readSpreadsheet`) into a workbook that is
 * open: Import in the editor. The file goes in as new tabs, over a tab,
 * under a tab's data, or at a cell. It is always one op, so co-editors get
 * it as one change and one undo takes it out again.
 */

import { MAX_COLS, MAX_ROWS, rangesIntersect, type Range } from '../address';
import type { CellContent, Engine } from '../calc/engine';
import { rewriteRefs, translateFormula } from '../formula/references';
import type { Cell } from '../model/cell-store';
import { mapChartFormulas } from '../model/charts';
import { mapFilterFormulas, mapFormatFormulas, mapValidationFormulas } from '../model/rules';
import type { AxisSnapshot } from '../model/axis';
import type { DefinedName, Sheet, SheetSnapshot, WorkbookSnapshot } from '../model/workbook';
import { nameKey, normalize, type AxisEntry, type CellPatch, type Op } from '../ops/types';
import { MAX_DIM_SIZE } from '../ops/validate';

/** Where an imported file goes. `source` is the file's sheet to take (its first when out of range). */
export type ImportPlacement =
  /** Every sheet of the file as a new tab, the first at tab position `index`. */
  | { kind: 'newSheets'; index: number; newId: () => string }
  /** Everything on the tab is replaced by the file's sheet; the tab keeps its name, colour and comments. */
  | { kind: 'replaceSheet'; sheetId: string; source: number }
  /** The file's sheet goes under the tab's last row with data, from column A. */
  | { kind: 'append'; sheetId: string; source: number }
  /** The file's sheet goes at (row, col), over the cells there. */
  | { kind: 'atCell'; sheetId: string; row: number; col: number; source: number };

export interface PlacedImport {
  op: Op;
  /** The tab to show afterwards: the first new one, or the one written to. */
  sheetId: string;
  /** Where the file's cells landed on that tab; null for new tabs. */
  range: Range | null;
  /** Named ranges of the file the workbook already has: those keep what they were. */
  namesKept: number;
}

/**
 * Why a file cannot go where it was asked to: it has nothing to put there
 * (`noData`), or it runs past the last row or column (`doesNotFit`).
 */
export class PlaceError extends Error {
  constructor(
    message: string,
    readonly code: 'noData' | 'doesNotFit',
  ) {
    super(message);
    this.name = 'PlaceError';
  }
}

/** The op that puts `file` where `placement` says. Throws `PlaceError` when it cannot go there. */
export function placeImport(engine: Engine, file: WorkbookSnapshot, placement: ImportPlacement): PlacedImport {
  if (file.sheets.length === 0) throw new PlaceError('The file has no sheets', 'noData');
  if (placement.kind === 'newSheets') return asNewSheets(engine, file, placement.index, placement.newId);
  const target = engine.workbook.getSheet(placement.sheetId);
  if (!target) throw new Error(`Unknown sheet ${placement.sheetId}`);
  const source = sourceSheet(file, placement.source, target.name);
  if (placement.kind === 'replaceSheet') return overSheet(target, source);
  if (placement.kind === 'append') return atCell(target, source, lastDataRow(engine, target) + 1, 0);
  return atCell(target, source, placement.row, placement.col);
}

// ---------------------------------------------------------------------------
// New tabs
// ---------------------------------------------------------------------------

function asNewSheets(engine: Engine, file: WorkbookSnapshot, index: number, newId: () => string): PlacedImport {
  const taken = new Set(engine.workbook.sheets.map((s) => s.name.toLowerCase()));
  const renames = new Map<string, string>();
  const ids = new Map<string, string>();
  const names = file.sheets.map((sheet) => {
    const name = uniqueName(cleanSheetName(sheet.name), taken);
    taken.add(name.toLowerCase());
    if (name !== sheet.name) renames.set(sheet.name.toLowerCase(), name);
    ids.set(sheet.id, newId());
    return name;
  });
  // The file's formulas name its sheets as the file did: they follow the renames.
  const rename = (formula: string) => renameSheets(formula, renames);
  const ops: Op[] = file.sheets.map((sheet, i) => {
    const sheetId = ids.get(sheet.id)!;
    const name = names[i]!;
    return { type: 'addSheet', sheetId, name, index: index + i, snapshot: tabSnapshot(withFormulas(sheet, rename), sheetId, name) };
  });
  const { set, kept } = fileNames(engine, file.names ?? [], ids, rename);
  if (set.length > 0) ops.push({ type: 'patchNames', set });
  return { op: { type: 'batch', ops }, sheetId: ids.get(file.sheets[0]!.id)!, range: null, namesKept: kept };
}

/** A sheet name the workbook takes: without the characters sheet names may not have, at most 100 long. */
export function cleanSheetName(name: string): string {
  const clean = name
    .replace(/[\\/?*[\]:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
  return clean || 'Sheet1';
}

/** `base`, or `base 2`, `base 3`, … when another tab has that name (names compare without case). */
function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`;
    const name = `${base.slice(0, 100 - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** A file's sheet as a new tab: its own id and name, without what belongs to the file's workbook only. */
function tabSnapshot(sheet: SheetSnapshot, id: string, name: string): SheetSnapshot {
  // Comments and connected tables live in WeldSuite (WeldChat, data sources), not in files.
  const tab: SheetSnapshot = { ...sheet, id, name };
  delete tab.spills;
  delete tab.comments;
  delete tab.dataTables;
  return tab;
}

/**
 * The file's named ranges for the workbook: a sheet's own follow it to its
 * new tab, and a name the workbook already has stays as the workbook has it.
 */
function fileNames(
  engine: Engine,
  names: DefinedName[],
  ids: ReadonlyMap<string, string>,
  rename: (formula: string) => string,
): { set: DefinedName[]; kept: number } {
  const existing = new Set(engine.workbook.names.map(nameKey));
  const set: DefinedName[] = [];
  let kept = 0;
  for (const name of names) {
    const sheetId = name.sheetId === undefined ? undefined : ids.get(name.sheetId);
    if (name.sheetId !== undefined && sheetId === undefined) continue;
    const next: DefinedName = { name: name.name, formula: rename(name.formula), ...(sheetId !== undefined && { sheetId }) };
    if (existing.has(nameKey(next))) kept++;
    else set.push(next);
  }
  return { set, kept };
}

// ---------------------------------------------------------------------------
// One sheet of the file onto a tab
// ---------------------------------------------------------------------------

/** The file's sheet to take, with references to it by name pointing at the tab it goes on. */
function sourceSheet(file: WorkbookSnapshot, index: number, targetName: string): SheetSnapshot {
  const sheet = file.sheets[index] ?? file.sheets[0]!;
  if (sheet.name.toLowerCase() === targetName.toLowerCase()) return sheet;
  const renames = new Map([[sheet.name.toLowerCase(), targetName]]);
  return withFormulas(sheet, (formula) => renameSheets(formula, renames));
}

/** Everything on `target` replaced by `source`, as if the tab had been read from the file. */
function overSheet(target: Sheet, source: SheetSnapshot): PlacedImport {
  const sheetId = target.id;
  const ops: Op[] = [];
  const keep = keptExtent(target);
  const size = { rowCount: Math.max(source.rowCount, keep.rows), colCount: Math.max(source.colCount, keep.cols) };
  // Grown first, so every write lands inside the grid; shrunk at the end, once what was there is gone.
  const grown = { rowCount: Math.max(size.rowCount, target.rowCount), colCount: Math.max(size.colCount, target.colCount) };
  if (grown.rowCount !== target.rowCount || grown.colCount !== target.colCount) ops.push({ type: 'setGridSize', sheetId, ...grown });

  if (target.merges.length > 0) ops.push({ type: 'unmerge', sheetId, ranges: [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }] });
  const incoming = new Set(source.cells.map(([row, col]) => row * MAX_COLS + col));
  const cells: CellPatch[] = [];
  const styles: [number, number, string | null][] = [];
  target.cells.forEach((row, col, cell) => {
    if (incoming.has(row * MAX_COLS + col)) return;
    if (cell.f !== undefined || cell.v !== null) cells.push([row, col, null]);
    if (cell.s !== undefined) styles.push([row, col, null]);
  });
  for (const [row, col, cell] of source.cells) {
    cells.push([row, col, contentOf(cell)]);
    styles.push([row, col, cell.s ?? null]);
  }
  const rows = axisChanges(target.rows.toJSON(), source.rows, source.rowCount, false);
  const cols = axisChanges(target.cols.toJSON(), source.cols, source.colCount, true);
  ops.push({ type: 'setCells', sheetId, cells }, { type: 'setStyles', sheetId, cells: styles, rows: rows.styles, cols: cols.styles });
  for (const [axis, changes] of [['row', rows], ['col', cols]] as const) {
    ops.push(
      { type: 'resizeDims', sheetId, axis, entries: changes.sizes },
      { type: 'hideDims', sheetId, axis, indices: changes.shown, hidden: false },
      { type: 'hideDims', sheetId, axis, indices: changes.hidden, hidden: true },
    );
  }
  if (source.merges?.length) ops.push({ type: 'merge', sheetId, ranges: source.merges });

  const freeze = source.freeze ?? { rows: 0, cols: 0 };
  if (freeze.rows !== target.freeze.rows || freeze.cols !== target.freeze.cols) ops.push({ type: 'setFreeze', sheetId, ...freeze });
  if (target.filter || source.filter) ops.push({ type: 'setFilter', sheetId, filter: source.filter ?? null });
  ops.push(
    { type: 'patchConditionalFormats', sheetId, remove: target.conditionalFormats.map((r) => r.id), set: source.conditionalFormats ?? [] },
    { type: 'patchValidations', sheetId, remove: target.validations.map((r) => r.id), set: source.validations ?? [] },
    { type: 'patchCharts', sheetId, remove: target.charts.map((c) => c.id), set: source.charts ?? [] },
  );
  if (size.rowCount !== grown.rowCount || size.colCount !== grown.colCount) ops.push({ type: 'setGridSize', sheetId, ...size });
  return { op: normalize({ type: 'batch', ops }), sheetId, range: extentOf(source, 0, 0), namesKept: 0 };
}

/**
 * The rows (columns) a replaced tab needs for what it keeps: its comments and
 * connected tables stay where they are.
 */
function keptExtent(sheet: Sheet): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const c of sheet.comments) {
    if (!c.cell) continue;
    rows = Math.max(rows, c.cell.row + 1);
    cols = Math.max(cols, c.cell.col + 1);
  }
  for (const t of sheet.dataTables) {
    rows = Math.max(rows, t.range.r2 + 1);
    cols = Math.max(cols, t.range.c2 + 1);
  }
  return { rows, cols };
}

interface AxisChanges {
  sizes: AxisEntry<number>[];
  styles: AxisEntry<string>[];
  /** Hidden now, not in the file. */
  shown: number[];
  /** Hidden in the file, not now. */
  hidden: number[];
}

/**
 * What turns a tab's rows (columns) `now` into the file's `next`. A tab's
 * default size cannot change, so where the file's default width differs,
 * its columns get that width each.
 */
function axisChanges(now: AxisSnapshot, next: AxisSnapshot, count: number, fillDefault: boolean): AxisChanges {
  const nextSizes = new Map(next.sizes ?? []);
  const sizes: AxisEntry<number>[] = [];
  for (const [i] of now.sizes ?? []) if (!nextSizes.has(i)) sizes.push([i, null]);
  for (const [i, px] of nextSizes) sizes.push([i, clampSize(px)]);
  if (fillDefault && next.defaultSize !== now.defaultSize) {
    const width = clampSize(next.defaultSize);
    for (let i = 0; i < count; i++) if (!nextSizes.has(i)) sizes.push([i, width]);
  }

  const nextStyles = new Map(next.styles ?? []);
  const styles: AxisEntry<string>[] = [];
  for (const [i] of now.styles ?? []) if (!nextStyles.has(i)) styles.push([i, null]);
  for (const [i, key] of nextStyles) styles.push([i, key]);

  const wasHidden = new Set(now.hidden ?? []);
  const isHidden = new Set(next.hidden ?? []);
  return {
    sizes,
    styles,
    shown: [...wasHidden].filter((i) => !isHidden.has(i)),
    hidden: [...isHidden].filter((i) => !wasHidden.has(i)),
  };
}

function clampSize(px: number): number {
  return Math.max(0, Math.min(MAX_DIM_SIZE, Math.round(px)));
}

/**
 * `source` written with its A1 at (top, left) of `target`, over the cells
 * there (as a paste of the whole block): its formulas move as a pasted copy's
 * do, and its merges come along. The tab's layout and rules stay.
 */
function atCell(target: Sheet, source: SheetSnapshot, top: number, left: number): PlacedImport {
  const sheetId = target.id;
  const range = extentOf(source, top, left);
  if (!range) throw new PlaceError('The file has no cells to import', 'noData');
  if (range.r2 >= MAX_ROWS || range.c2 >= MAX_COLS) throw new PlaceError('The file does not fit on the sheet from there', 'doesNotFit');

  const ops: Op[] = [];
  const rowCount = Math.max(target.rowCount, range.r2 + 1);
  const colCount = Math.max(target.colCount, range.c2 + 1);
  if (rowCount !== target.rowCount || colCount !== target.colCount) ops.push({ type: 'setGridSize', sheetId, rowCount, colCount });
  if (target.merges.some((m) => rangesIntersect(m, range))) ops.push({ type: 'unmerge', sheetId, ranges: [range] });

  const incoming = new Set(source.cells.map(([row, col]) => (row + top) * MAX_COLS + col + left));
  const cells: CellPatch[] = [];
  const styles: [number, number, string | null][] = [];
  target.cells.forEachInRange(range, (row, col, cell) => {
    if (incoming.has(row * MAX_COLS + col)) return;
    if (cell.f !== undefined || cell.v !== null) cells.push([row, col, null]);
    if (cell.s !== undefined) styles.push([row, col, null]);
  });
  for (const [row, col, cell] of source.cells) {
    const content = contentOf(cell);
    cells.push([row + top, col + left, content?.f === undefined ? content : { f: translateFormula(content.f, top, left) }]);
    styles.push([row + top, col + left, cell.s ?? null]);
  }
  ops.push({ type: 'setCells', sheetId, cells }, { type: 'setStyles', sheetId, cells: styles });
  const merges = (source.merges ?? []).map((m) => ({ r1: m.r1 + top, c1: m.c1 + left, r2: m.r2 + top, c2: m.c2 + left }));
  if (merges.length > 0) ops.push({ type: 'merge', sheetId, ranges: merges });
  return { op: normalize({ type: 'batch', ops }), sheetId, range, namesKept: 0 };
}

/** The last row of `sheet` with a value, a formula or a spilled result; -1 when it has none. */
function lastDataRow(engine: Engine, sheet: Sheet): number {
  let last = -1;
  sheet.cells.forEach((row, _col, cell) => {
    if (row > last && (cell.f !== undefined || cell.v !== null)) last = row;
  });
  for (const spill of engine.spillsOn(sheet.id)) last = Math.max(last, spill.area.r2);
  return last;
}

/** The block a sheet's cells and merges cover from its A1, put at (top, left); null for a sheet with none. */
function extentOf(sheet: SheetSnapshot, top: number, left: number): Range | null {
  let r2 = -1;
  let c2 = -1;
  for (const [row, col] of sheet.cells) {
    r2 = Math.max(r2, row);
    c2 = Math.max(c2, col);
  }
  for (const m of sheet.merges ?? []) {
    r2 = Math.max(r2, m.r2);
    c2 = Math.max(c2, m.c2);
  }
  if (r2 < 0) return null;
  return { r1: top, c1: left, r2: r2 + top, c2: c2 + left };
}

// ---------------------------------------------------------------------------
// Formulas
// ---------------------------------------------------------------------------

/** What a cell holds, as a cell write sets it (a formula's stored result is worked out again). */
function contentOf(cell: Cell): CellContent | null {
  if (cell.f !== undefined) return { f: cell.f };
  return cell.v === null ? null : { v: cell.v };
}

/** References to the sheets in `renames` (by lower-case name) pointing at their new names, all at once. */
function renameSheets(formula: string, renames: ReadonlyMap<string, string>): string {
  if (renames.size === 0) return formula;
  return rewriteRefs(formula, (ref) => {
    const name = ref.sheet === null ? undefined : renames.get(ref.sheet.toLowerCase());
    return name === undefined ? undefined : { ...ref, sheet: name };
  });
}

/** `sheet` with `fn` applied to every formula it holds: cells, filter, rules and charts. */
function withFormulas(sheet: SheetSnapshot, fn: (formula: string) => string): SheetSnapshot {
  const out: SheetSnapshot = {
    ...sheet,
    cells: sheet.cells.map(([row, col, cell]) => [row, col, cell.f === undefined ? cell : { ...cell, f: fn(cell.f) }]),
  };
  if (sheet.filter) out.filter = mapFilterFormulas(sheet.filter, fn);
  if (sheet.conditionalFormats) out.conditionalFormats = sheet.conditionalFormats.map((cf) => mapFormatFormulas(cf, fn));
  if (sheet.validations) out.validations = sheet.validations.map((dv) => mapValidationFormulas(dv, fn));
  if (sheet.charts) out.charts = sheet.charts.map((chart) => mapChartFormulas(chart, fn));
  return out;
}
