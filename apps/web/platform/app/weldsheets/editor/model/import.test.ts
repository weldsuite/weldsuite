// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyOp, EN_LOCALE, Engine, ImportError, Sheet, Workbook, writeXlsx } from '@weldsuite/sheets-engine';
import {
  DEFAULT_CHOICES,
  ImportIntoError,
  importFailureCode,
  importInto,
  previewImport,
  previewRows,
  separatorOf,
  type ImportChoices,
  type ImportSource,
} from './import';
import { cellSelection } from './selection';
import { SheetController } from './sheet-controller';

function make() {
  const ctl = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
  ctl.setInputs([
    { sheetId: ctl.activeSheetId, row: 0, col: 0, text: 'Name' },
    { sheetId: ctl.activeSheetId, row: 1, col: 0, text: 'Pear' },
  ]);
  return ctl;
}

const csv = (name: string, body: string): ImportSource => ({ name, bytes: new TextEncoder().encode(body) });
const choose = (patch: Partial<ImportChoices>): ImportChoices => ({ ...DEFAULT_CHOICES, ...patch });

async function run(ctl: SheetController, source: ImportSource, choices: ImportChoices) {
  return importInto(ctl, source, choices, await previewImport(source, EN_LOCALE));
}

/** An .xlsx with two sheets, Prices and Stock. */
async function xlsx(): Promise<ImportSource> {
  const wb = new Workbook();
  wb.sheets.push(new Sheet('a', 'Prices'), new Sheet('b', 'Stock'));
  const engine = new Engine(wb);
  applyOp(engine, { type: 'setCells', sheetId: 'a', cells: [[0, 0, { v: 'price' }]] });
  applyOp(engine, { type: 'setCells', sheetId: 'b', cells: [[0, 0, { v: 'stock' }], [1, 0, { v: 7 }], [2, 0, { f: 'A2*2' }]] });
  return { name: 'Warehouse.xlsx', bytes: await writeXlsx(engine) };
}

describe('the import options', () => {
  it('finds, picks or waits for the separator', () => {
    expect(separatorOf(choose({ separator: 'auto' }), 'a;b;c\n1;2;3\n')).toBe(';');
    expect(separatorOf(choose({ separator: 'tab' }), 'a,b')).toBe('\t');
    expect(separatorOf(choose({ separator: 'custom', customSeparator: '' }), 'a|b')).toBeNull();
    expect(separatorOf(choose({ separator: 'custom', customSeparator: '|' }), 'a|b')).toBe('|');
  });

  it('previews the first rows and columns as the separator splits them', () => {
    expect(previewRows('﻿a;b;c\n1;2;3\n4;5;6\n', ';', 2, 2)).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('lists the sheets of an .xlsx, and refuses a file WeldSheets cannot read', async () => {
    const preview = await previewImport(await xlsx());
    expect(preview.sheets).toEqual(['Prices', 'Stock']);
    expect(preview.text).toBeNull();
    await expect(previewImport({ name: 'old.xls', bytes: new Uint8Array([0xd0, 0xcf, 0x11]) })).rejects.toBeInstanceOf(ImportError);
  });
});

describe('importing into the open spreadsheet', () => {
  it('adds a CSV as a new tab, opens it, and one undo takes it out', async () => {
    const ctl = make();
    await run(ctl, csv('Orders.csv', 'id,total\n1,9.5\n'), choose({ location: 'newSheets' }));
    expect(ctl.engine.workbook.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Orders']);
    expect(ctl.sheet.name).toBe('Orders');
    expect(ctl.engine.getValue(ctl.activeSheetId, 1, 1)).toBe(9.5);
    ctl.undo();
    expect(ctl.engine.workbook.sheets.map((s) => s.name)).toEqual(['Sheet1']);
  });

  it('writes at the selected cell and selects what it wrote', async () => {
    const ctl = make();
    ctl.select(cellSelection(4, 1));
    await run(ctl, csv('x.csv', 'a;b\n1;2\n'), choose({ location: 'atCell', separator: 'semicolon' }));
    expect(ctl.selection.ranges).toEqual([{ r1: 4, c1: 1, r2: 5, c2: 2 }]);
    expect(ctl.engine.getValue(ctl.activeSheetId, 5, 2)).toBe(2);
    expect(ctl.engine.getValue(ctl.activeSheetId, 0, 0)).toBe('Name');
  });

  it('appends under the data, as text when asked', async () => {
    const ctl = make();
    await run(ctl, csv('x.csv', '007,1/2\n'), choose({ location: 'append', convert: false }));
    expect(ctl.engine.getValue(ctl.activeSheetId, 2, 0)).toBe('007');
    expect(ctl.engine.getValue(ctl.activeSheetId, 2, 1)).toBe('1/2');
  });

  it('places the file after a cell edit still open, as if it had been committed', async () => {
    const ctl = make();
    ctl.select(cellSelection(2, 0));
    ctl.beginEdit({ text: 'Typed' });
    await run(ctl, csv('x.csv', 'x\n'), choose({ location: 'append' }));
    expect(ctl.editing).toBeNull();
    expect(ctl.engine.getValue(ctl.activeSheetId, 2, 0)).toBe('Typed');
    expect(ctl.engine.getValue(ctl.activeSheetId, 3, 0)).toBe('x');

    const replaced = make();
    replaced.select(cellSelection(8, 2));
    replaced.beginEdit({ text: 'stray' });
    await run(replaced, csv('x.csv', 'a\n'), choose({ location: 'replaceSheet' }));
    expect(replaced.engine.getValue(replaced.activeSheetId, 8, 2)).toBeNull();
    expect(replaced.engine.getValue(replaced.activeSheetId, 0, 0)).toBe('a');
  });

  it('replaces the tab with the sheet chosen from an .xlsx', async () => {
    const ctl = make();
    const outcome = await run(ctl, await xlsx(), choose({ location: 'replaceSheet', source: 1 }));
    expect(outcome.warnings).toEqual([]);
    expect(ctl.sheet.name).toBe('Sheet1');
    expect(ctl.engine.getValue(ctl.activeSheetId, 0, 0)).toBe('stock');
    expect(ctl.engine.getValue(ctl.activeSheetId, 2, 0)).toBe(14);
    expect(ctl.engine.getValue(ctl.activeSheetId, 1, 0)).toBe(7);
  });

  it('refuses when the spreadsheet can no longer be edited', async () => {
    const ctl = make();
    const source = csv('x.csv', 'a\n');
    const preview = await previewImport(source);
    ctl.setReadOnly(true);
    const failure = await importInto(ctl, source, DEFAULT_CHOICES, preview).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ImportIntoError);
    expect(importFailureCode(failure)).toBe('readOnly');
    expect(ctl.engine.workbook.sheets).toHaveLength(1);
  });

  it('refuses a file too large to send to co-editors as one change', async () => {
    const ctl = make();
    const field = 'x'.repeat(130);
    const line = Array.from({ length: 50 }, () => field).join(',');
    const body = Array.from({ length: 2000 }, () => line).join('\n');
    const failure = await run(ctl, csv('big.csv', body), choose({ location: 'newSheets', convert: false })).catch((err: unknown) => err);
    expect(importFailureCode(failure)).toBe('tooLargeHere');
    expect(ctl.engine.workbook.sheets).toHaveLength(1);
  });
});
