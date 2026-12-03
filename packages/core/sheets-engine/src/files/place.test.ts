import { describe, expect, it } from 'vitest';
import { Engine } from '../calc/engine';
import { Sheet, Workbook, type SheetSnapshot, type WorkbookSnapshot } from '../model/workbook';
import { styleKey } from '../model/styles';
import { applyOp } from '../ops/apply';
import { validateOp } from '../ops/validate';
import type { Op } from '../ops/types';
import { readCsv } from './csv';
import { readSpreadsheet } from './index';
import { PlaceError, cleanSheetName, placeImport } from './place';

const text = (s: string) => new TextEncoder().encode(s);

/** A workbook with Sheet1 (values, a merge, a rule, a comment) and Report, whose formula reads Sheet1. */
function workbook(): Engine {
  const wb = new Workbook();
  wb.sheets.push(new Sheet('s1', 'Sheet1'), new Sheet('s2', 'Report'));
  const engine = new Engine(wb);
  const bold = styleKey({ bold: true });
  applyOp(engine, {
    type: 'batch',
    ops: [
      { type: 'setCells', sheetId: 's1', cells: [[0, 0, { v: 'old' }], [1, 0, { v: 2 }], [5, 3, { v: 'far' }]] },
      { type: 'setStyles', sheetId: 's1', cells: [[9, 0, bold!]] },
      { type: 'merge', sheetId: 's1', ranges: [{ r1: 3, c1: 0, r2: 3, c2: 2 }] },
      { type: 'resizeDims', sheetId: 's1', axis: 'col', entries: [[4, 250]] },
      {
        type: 'patchConditionalFormats',
        sheetId: 's1',
        set: [{ id: 'cf-old', order: 0, ranges: [{ r1: 0, c1: 0, r2: 9, c2: 0 }], rule: { type: 'condition', condition: { type: 'notEmpty' }, style: { bold: true } } }],
      },
      { type: 'patchComments', sheetId: 's1', set: [{ id: 'c1', authorId: 'u1', createdAt: 1, cell: { row: 1, col: 0 } }] },
      { type: 'setCells', sheetId: 's2', cells: [[0, 0, { f: 'Sheet1!A2*10' }]] },
    ],
  });
  return engine;
}

/** A file with two sheets: Sheet1, and Totals reading it by name. */
function twoSheetFile(): WorkbookSnapshot {
  const sheet = (id: string, name: string, cells: SheetSnapshot['cells']): SheetSnapshot => ({
    id,
    name,
    rowCount: 1000,
    colCount: 26,
    rows: { defaultSize: 21 },
    cols: { defaultSize: 100 },
    cells,
  });
  return {
    version: 1,
    sheets: [
      sheet('f1', 'Sheet1', [
        [0, 0, { v: 'Item' }],
        [1, 0, { v: 5 }],
        [2, 0, { v: null, f: 'Sheet1!A2*2' }],
      ]),
      sheet('f2', 'Totals', [[0, 0, { v: null, f: 'SUM(Sheet1!A2:A3)' }]]),
    ],
    names: [
      { name: 'Amounts', formula: 'Sheet1!$A$2:$A$3' },
      { name: 'Local', formula: 'Totals!$A$1', sheetId: 'f2' },
    ],
  };
}

/** Applies `op` as a room would: refused when it would not validate. Returns its inverse. */
function apply(engine: Engine, op: Op): Op {
  expect(validateOp(engine.workbook, op)).toBeNull();
  return applyOp(engine, op);
}

const cellsOf = (engine: Engine, sheetId: string) => engine.toSnapshot().sheets.find((s) => s.id === sheetId)!.cells;

describe('importing into an open workbook', () => {
  it('adds every sheet of a file as new tabs, renaming the ones whose name is taken', () => {
    const engine = workbook();
    let n = 0;
    const placed = placeImport(engine, twoSheetFile(), { kind: 'newSheets', index: 2, newId: () => `new${++n}` });
    apply(engine, placed.op);

    expect(engine.workbook.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Report', 'Sheet1 2', 'Totals']);
    expect(placed.sheetId).toBe('new1');
    // The file's formulas read the file's sheets, under their new names.
    expect(engine.cellFormula('new1', 2, 0)).toBe("'Sheet1 2'!A2*2");
    expect(engine.getValue('new1', 2, 0)).toBe(10);
    expect(engine.getValue('new2', 0, 0)).toBe(15);
    expect(engine.workbook.names).toEqual([
      { name: 'Amounts', formula: "'Sheet1 2'!$A$2:$A$3" },
      { name: 'Local', formula: 'Totals!$A$1', sheetId: 'new2' },
    ]);
    // The workbook's own tabs are untouched.
    expect(engine.getValue('s2', 0, 0)).toBe(20);
  });

  it('keeps a named range the workbook already has', () => {
    const engine = workbook();
    apply(engine, { type: 'patchNames', set: [{ name: 'amounts', formula: 'Report!$A$1' }] });
    let n = 0;
    const placed = placeImport(engine, twoSheetFile(), { kind: 'newSheets', index: 2, newId: () => `new${++n}` });
    apply(engine, placed.op);
    expect(placed.namesKept).toBe(1);
    expect(engine.workbook.names.find((d) => d.name.toLowerCase() === 'amounts')?.formula).toBe('Report!$A$1');
  });

  it('names a tab after a CSV file without the characters tab names may not have', async () => {
    expect(cleanSheetName('Q1 [final]: sales/costs?')).toBe('Q1 final sales costs');
    expect(cleanSheetName('***')).toBe('Sheet1');
    const engine = workbook();
    const { workbook: file } = await readSpreadsheet('Report.csv', text('a,b\n1,2\n'));
    const placed = placeImport(engine, file, { kind: 'newSheets', index: 2, newId: () => 'csv' });
    apply(engine, placed.op);
    expect(engine.workbook.getSheet('csv')?.name).toBe('Report 2');
  });

  it('replaces everything on a tab, keeping its name, its comments and the formulas that read it', () => {
    const engine = workbook();
    const before = engine.toSnapshot();
    const placed = placeImport(engine, twoSheetFile(), { kind: 'replaceSheet', sheetId: 's1', source: 0 });
    const inverse = apply(engine, placed.op);

    const sheet = engine.workbook.requireSheet('s1');
    expect(sheet.name).toBe('Sheet1');
    expect(cellsOf(engine, 's1').map(([r, c, cell]) => [r, c, cell.v])).toEqual([
      [0, 0, 'Item'],
      [1, 0, 5],
      [2, 0, 10],
    ]);
    expect(sheet.merges).toEqual([]);
    expect(sheet.conditionalFormats).toEqual([]);
    expect(sheet.cols.storedSize(4)).toBeUndefined();
    expect(sheet.comments.map((c) => c.id)).toEqual(['c1']);
    // Report still reads Sheet1!A2: the tab was never deleted.
    expect(engine.getValue('s2', 0, 0)).toBe(50);
    expect(placed.range).toEqual({ r1: 0, c1: 0, r2: 2, c2: 0 });

    // One undo puts the tab back as it was.
    apply(engine, inverse);
    expect(engine.toSnapshot()).toEqual(before);
  });

  it('points a replaced tab’s references to itself at its own name', () => {
    const engine = workbook();
    const file = twoSheetFile();
    file.sheets[0]!.name = 'Imported';
    file.sheets[0]!.cells[2] = [2, 0, { v: null, f: 'Imported!A2*2' }];
    apply(engine, placeImport(engine, file, { kind: 'replaceSheet', sheetId: 's1', source: 0 }).op);
    expect(engine.cellFormula('s1', 2, 0)).toBe('Sheet1!A2*2');
    expect(engine.getValue('s1', 2, 0)).toBe(10);
  });

  it('takes the sheet asked for from a file with several', () => {
    const engine = workbook();
    apply(engine, placeImport(engine, twoSheetFile(), { kind: 'replaceSheet', sheetId: 's2', source: 1 }).op);
    expect(engine.cellFormula('s2', 0, 0)).toBe('SUM(Sheet1!A2:A3)');
  });

  it('appends under the last row with data, moving formulas with their cells', () => {
    const engine = workbook();
    const placed = placeImport(engine, twoSheetFile(), { kind: 'append', sheetId: 's1', source: 0 });
    apply(engine, placed.op);
    // Row 6 (F6 = 'far') is the last with data; the bold but empty row 10 does not count.
    expect(placed.range).toEqual({ r1: 6, c1: 0, r2: 8, c2: 0 });
    expect(engine.getValue('s1', 6, 0)).toBe('Item');
    expect(engine.cellFormula('s1', 8, 0)).toBe('Sheet1!A8*2');
    expect(engine.getValue('s1', 8, 0)).toBe(10);
    expect(engine.getValue('s1', 0, 0)).toBe('old');
  });

  it('appends to an empty tab from A1', () => {
    const engine = workbook();
    const placed = placeImport(engine, readCsv('x,y\n').workbook, { kind: 'append', sheetId: 's2', source: 0 });
    // Report's only cell has a formula: data, so the file goes under it.
    expect(placed.range).toEqual({ r1: 1, c1: 0, r2: 1, c2: 1 });
    apply(engine, { type: 'addSheet', sheetId: 's3', name: 'Empty', index: 2 });
    expect(placeImport(engine, readCsv('x,y\n').workbook, { kind: 'append', sheetId: 's3', source: 0 }).range).toEqual({ r1: 0, c1: 0, r2: 0, c2: 1 });
  });

  it('writes the file over the block at a cell, and leaves the rest of the tab', () => {
    const engine = workbook();
    const file = readCsv('a,,c\n1,2,3\n').workbook;
    const placed = placeImport(engine, file, { kind: 'atCell', sheetId: 's1', row: 0, col: 0, source: 0 });
    apply(engine, placed.op);
    expect(placed.range).toEqual({ r1: 0, c1: 0, r2: 1, c2: 2 });
    expect(engine.getValue('s1', 0, 0)).toBe('a');
    // The file's empty field empties the cell under it.
    expect(engine.getValue('s1', 0, 1)).toBeNull();
    expect(engine.getValue('s1', 1, 2)).toBe(3);
    // Outside the block nothing changes, merges included.
    expect(engine.getValue('s1', 5, 3)).toBe('far');
    expect(engine.workbook.requireSheet('s1').merges).toEqual([{ r1: 3, c1: 0, r2: 3, c2: 2 }]);
  });

  it('grows the tab for a file that runs past its edge', () => {
    const engine = workbook();
    const placed = placeImport(engine, readCsv('a,b\n').workbook, { kind: 'atCell', sheetId: 's1', row: 999, col: 25, source: 0 });
    apply(engine, placed.op);
    const sheet = engine.workbook.requireSheet('s1');
    expect([sheet.rowCount, sheet.colCount]).toEqual([1000, 27]);
    expect(engine.getValue('s1', 999, 26)).toBe('b');
  });

  it('refuses a file that does not fit from the cell, or has nothing in it', () => {
    const engine = workbook();
    const wide = readCsv('a,b,c\n').workbook;
    expect(() => placeImport(engine, wide, { kind: 'atCell', sheetId: 's1', row: 0, col: 16_383, source: 0 })).toThrow(PlaceError);
    const empty = readCsv('').workbook;
    expect(() => placeImport(engine, empty, { kind: 'atCell', sheetId: 's1', row: 0, col: 0, source: 0 })).toThrow(
      expect.objectContaining({ code: 'noData' }),
    );
  });
});

describe('reading delimited text for an import', () => {
  it('keeps every field as text when asked', () => {
    const { workbook: file } = readCsv('1,2026-01-15,=1+2,12%\n', { convert: false });
    expect(file.sheets[0]!.cells.map(([, , cell]) => cell)).toEqual([{ v: '1' }, { v: '2026-01-15' }, { v: '=1+2' }, { v: '12%' }]);
  });

  it('splits a .tsv on the separator asked for', async () => {
    const { workbook: file } = await readSpreadsheet('Stock.tsv', text('a;b\tc\n'), { delimiter: ';' });
    expect(file.sheets[0]!.cells.map(([, , cell]) => cell.v)).toEqual(['a', 'b\tc']);
  });
});
