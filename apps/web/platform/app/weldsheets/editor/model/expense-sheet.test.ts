import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EN_LOCALE, type Range } from '@weldsuite/sheets-engine';
import { chartRange, insertChart } from './charts';
import { copySelection, moveCells, pasteInto } from './clipboard';
import { handleEditKey, handleGridKey, type KeyInput } from './keyboard';
import { createPivotTable } from './pivots';
import { saveFormat, saveValidation, selectedTable, setFilterColumn, sortByColumn, toggleFilter } from './rules';
import { cellSelection, wholeRows } from './selection';
import { SheetController } from './sheet-controller';

const EUR = '"€"#,##0.00';

/** An expense sheet: titles in row 3, bills in rows 4 to 8, their total in row 9 (A3:E9), a drop-down list and a colour rule on Paid. */
function make() {
  const ctl = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
  ctl.setInput(0, 0, 'Office expenses');
  const rows = [
    ['Date', 'Supplier', 'Category', 'Amount', 'Paid'],
    ['1/5/2027', 'KPN', 'Phone', '100', 'Yes'],
    ['1/9/2027', 'Total Energies', 'Fuel', '40', 'No'],
    ['1/12/2027', 'KPN', 'Phone', '60', 'Yes'],
    ['1/20/2027', 'Bol', 'Office', '25', 'No'],
    ['2/1/2027', 'NS', 'Travel', '15', 'Yes'],
  ];
  rows.forEach((cells, r) => cells.forEach((text, c) => ctl.setInput(r + 2, c, text)));
  pick(ctl, { r1: 3, c1: 3, r2: 8, c2: 3 });
  ctl.format({ numFmt: EUR });
  pick(ctl, { r1: 2, c1: 0, r2: 2, c2: 4 });
  ctl.format({ bold: true });
  ctl.setInput(8, 0, 'Total');
  ctl.setInput(8, 3, '=SUM(D4:D8)');
  pick(ctl, { r1: 8, c1: 0, r2: 8, c2: 4 });
  ctl.format({ bold: true });
  saveValidation(ctl, { id: 'paid', ranges: [{ r1: 3, c1: 4, r2: 7, c2: 4 }], criteria: { type: 'list', values: ['Yes', 'No'] }, strict: false, dropdown: true });
  saveFormat(ctl, {
    id: 'red',
    order: 1,
    ranges: [{ r1: 3, c1: 4, r2: 7, c2: 4 }],
    rule: { type: 'condition', condition: { type: 'textIs', value: 'No' }, style: { fill: '#ff0000' } },
  });
  ctl.select(cellSelection(3, 0));
  return ctl;
}

function pick(ctl: SheetController, range: Range, active = { row: range.r1, col: range.c1 }) {
  ctl.select({ ranges: [range], active, anchor: active });
}

const value = (ctl: SheetController, row: number, col: number) => ctl.engine.getValue(ctl.activeSheetId, row, col);
const column = (ctl: SheetController, col: number, r1: number, r2: number) => Array.from({ length: r2 - r1 + 1 }, (_, i) => value(ctl, r1 + i, col));
const formula = (ctl: SheetController, row: number, col: number) => ctl.engine.getCell(ctl.activeSheetId, row, col)?.f;
const format = (ctl: SheetController, row: number, col: number) => ctl.engine.workbook.style(ctl.sheet, row, col)?.numFmt;
const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });

/** A filter on the table that hides the Phone bills: rows 4 and 6. */
function withoutPhone(ctl: SheetController) {
  ctl.select(cellSelection(4, 2));
  toggleFilter(ctl);
  setFilterColumn(ctl, 2, { condition: { type: 'textNotContains', value: 'Phone' } });
  expect([3, 4, 5, 6, 7, 8].filter((r) => ctl.sheet.rows.isFiltered(r))).toEqual([3, 5]);
}

// Fitting columns measures text on a canvas, which jsdom has not got.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('edits with a filter on', () => {
  it('leave the hidden rows alone: delete, formatting and Ctrl+Enter', () => {
    const ctl = make();
    withoutPhone(ctl);
    pick(ctl, { r1: 4, c1: 1, r2: 7, c2: 1 });
    ctl.clearContents();
    expect(column(ctl, 1, 3, 7)).toEqual(['KPN', null, 'KPN', null, null]);
    ctl.format({ italic: true });
    expect([4, 5, 6].map((r) => ctl.engine.workbook.style(ctl.sheet, r, 1)?.italic)).toEqual([true, undefined, true]);
    ctl.fillSelection('x');
    expect(column(ctl, 1, 3, 7)).toEqual(['KPN', 'x', 'KPN', 'x', 'x']);
  });

  it('fill down over the rows that show, with formulas moved by their real distance', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.setInput(4, 5, '=D5*2');
    pick(ctl, { r1: 4, c1: 5, r2: 7, c2: 5 });
    ctl.fillDown();
    expect([5, 6, 7].map((r) => formula(ctl, r, 5))).toEqual([undefined, 'D7*2', 'D8*2']);
    // A series counts on from one row that shows to the next.
    ctl.setInput(4, 6, '1');
    ctl.setInput(6, 6, '2');
    pick(ctl, { r1: 4, c1: 6, r2: 6, c2: 6 });
    ctl.fill({ r1: 4, c1: 6, r2: 7, c2: 6 });
    expect(column(ctl, 6, 4, 7)).toEqual([1, null, 2, 3]);
  });

  it('copies the first row down from the row above that shows', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.select(cellSelection(6, 1));
    ctl.fillDown();
    expect(value(ctl, 6, 1)).toBe('Total Energies');
  });

  it('copy only what shows, and paste into the rows that show', () => {
    const ctl = make();
    withoutPhone(ctl);
    pick(ctl, { r1: 4, c1: 1, r2: 7, c2: 1 });
    const { text } = copySelection(ctl);
    expect(text).toBe('Total Energies\nBol\nNS');
    ctl.select(cellSelection(4, 6));
    pasteInto(ctl, text, null);
    expect(column(ctl, 6, 4, 7)).toEqual(['Total Energies', null, 'Bol', 'NS']);
    expect(ctl.selection.ranges).toEqual([{ r1: 4, c1: 6, r2: 7, c2: 6 }]);
    // The same from another program.
    ctl.select(cellSelection(4, 7));
    pasteInto(ctl, 'a\nb', null);
    expect(column(ctl, 7, 4, 6)).toEqual(['a', null, 'b']);
  });

  it('cut empties only what shows', () => {
    const ctl = make();
    withoutPhone(ctl);
    pick(ctl, { r1: 4, c1: 1, r2: 7, c2: 1 });
    const { text } = copySelection(ctl, true);
    ctl.select(cellSelection(20, 1));
    pasteInto(ctl, text, null);
    expect(column(ctl, 1, 3, 7)).toEqual(['KPN', null, 'KPN', null, null]);
    expect(column(ctl, 1, 20, 22)).toEqual(['Total Energies', 'Bol', 'NS']);
  });

  it('delete only the rows that show, in one undo step', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.select({ ranges: [wholeRows(4, 6)], active: { row: 4, col: 0 }, anchor: { row: 4, col: 0 } });
    ctl.deleteDims('row');
    expect(column(ctl, 1, 3, 5)).toEqual(['KPN', 'KPN', 'NS']);
    ctl.undo();
    expect(column(ctl, 1, 3, 7)).toEqual(['KPN', 'Total Energies', 'KPN', 'Bol', 'NS']);
  });

  it('move a dragged block whole', () => {
    const ctl = make();
    withoutPhone(ctl);
    moveCells(ctl, { r1: 4, c1: 1, r2: 6, c2: 1 }, 4, 6, false);
    expect(column(ctl, 6, 4, 6)).toEqual(['Total Energies', 'KPN', 'Bol']);
  });
});

describe('moving around hidden rows and columns', () => {
  it('steps over them with the arrows, Enter and Tab', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.select(cellSelection(4, 1));
    ctl.move(1, 0);
    expect(ctl.selection.active.row).toBe(6);
    ctl.move(-1, 0);
    expect(ctl.selection.active.row).toBe(4);
    pick(ctl, { r1: 4, c1: 1, r2: 7, c2: 1 });
    ctl.advance(1, 0);
    expect(ctl.selection.active.row).toBe(6);
    ctl.select(cellSelection(4, 1));
    ctl.setHidden('col', true);
    ctl.select(cellSelection(4, 0));
    ctl.advance(0, 1);
    expect(ctl.selection.active).toEqual({ row: 4, col: 2 });
  });

  it('jumps to the edge of what shows', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.select(cellSelection(4, 2));
    ctl.move(1, 0, { jump: true });
    expect(ctl.selection.active.row).toBe(7);
  });

  it('goes on to the next row that shows when the typed value hides the row', () => {
    const ctl = make();
    withoutPhone(ctl);
    ctl.select(cellSelection(4, 2));
    ctl.beginEdit({ text: 'Phone' });
    handleEditKey(ctl, key('Enter'));
    expect(ctl.sheet.rows.isFiltered(4)).toBe(true);
    expect(ctl.selection.active).toEqual({ row: 6, col: 2 });
    // The same for a choice from the list, a paste or a delete: no Enter follows.
    ctl.setInput(6, 2, 'Phone');
    expect(ctl.selection.active).toEqual({ row: 7, col: 2 });
  });
});

describe('the sum in the status bar', () => {
  it('leaves out hidden rows and dates, and keeps the euro sign', () => {
    const ctl = make();
    pick(ctl, { r1: 3, c1: 3, r2: 7, c2: 3 });
    expect(ctl.selectionStats()).toMatchObject({ count: 5, numbers: 5, sum: 240, numFmt: EUR });
    withoutPhone(ctl);
    pick(ctl, { r1: 3, c1: 3, r2: 7, c2: 3 });
    expect(ctl.selectionStats()).toMatchObject({ count: 3, sum: 80 });
    pick(ctl, { r1: 4, c1: 0, r2: 4, c2: 4 });
    expect(ctl.selectionStats()).toMatchObject({ count: 5, numbers: 1, sum: 40, numFmt: EUR });
    pick(ctl, { r1: 4, c1: 0, r2: 7, c2: 0 });
    expect(ctl.selectionStats()).toMatchObject({ count: 3, numbers: 0 });
  });

  it('takes amounts typed with and without cents as the same money', () => {
    const ctl = make();
    ctl.setInput(20, 0, '€99');
    ctl.setInput(21, 0, '€ 184.50');
    pick(ctl, { r1: 20, c1: 0, r2: 21, c2: 0 });
    expect(ctl.selectionStats()).toMatchObject({ sum: 283.5, numFmt: '"€ "#,##0.00' });
    ctl.setInput(22, 0, '$5');
    pick(ctl, { r1: 20, c1: 0, r2: 22, c2: 0 });
    expect(ctl.selectionStats()?.numFmt).toBeUndefined();
  });

  it('shows no format when the numbers have different ones', () => {
    const ctl = make();
    ctl.setInput(3, 5, '3');
    pick(ctl, { r1: 3, c1: 3, r2: 3, c2: 5 });
    expect(ctl.selectionStats()?.numFmt).toBeUndefined();
  });
});

describe('a row added to the table', () => {
  it('above the total is selected, looks like the others, has their rules and is counted', () => {
    const ctl = make();
    const summary = ctl.activeSheetId;
    ctl.addSheet();
    ctl.setInput(0, 0, '=SUMIF(Sheet1!C$4:C$8,"Phone",Sheet1!D$4:D$8)');
    const other = ctl.activeSheetId;
    ctl.setActiveSheet(summary);
    pick(ctl, { r1: 2, c1: 2, r2: 7, c2: 3 });
    insertChart(ctl);
    ctl.select(cellSelection(7, 0));
    ctl.insertDims('row', 'after');
    expect(ctl.selection.ranges).toEqual([{ r1: 8, c1: 0, r2: 8, c2: 0 }]);
    expect(format(ctl, 8, 3)).toBe(EUR);
    expect(ctl.engine.workbook.style(ctl.sheet, 8, 0)?.bold).toBeUndefined();
    expect(ctl.validationAt(8, 4)?.id).toBe('paid');
    expect(ctl.sheet.conditionalFormats[0]!.ranges).toEqual([{ r1: 3, c1: 4, r2: 8, c2: 4 }]);
    expect(formula(ctl, 9, 3)).toBe('SUM(D4:D9)');
    expect(ctl.engine.getCell(other, 0, 0)?.f).toBe('SUMIF(Sheet1!C$4:C$9,"Phone",Sheet1!D$4:D$9)');
    expect(ctl.sheet.charts[0]!.series[0]!.values).toContain('$9');
    ctl.setInput(8, 3, '1000');
    expect(value(ctl, 9, 3)).toBe(1240);
    ctl.undo();
    ctl.undo();
    expect(formula(ctl, 8, 3)).toBe('SUM(D4:D8)');
    expect(ctl.engine.getCell(other, 0, 0)?.f).toBe('SUMIF(Sheet1!C$4:C$8,"Phone",Sheet1!D$4:D$8)');
    expect(ctl.sheet.conditionalFormats[0]!.ranges).toEqual([{ r1: 3, c1: 4, r2: 7, c2: 4 }]);
  });

  it('with "insert above" on the total is a row of the table too', () => {
    const ctl = make();
    ctl.select(cellSelection(8, 0));
    ctl.insertDims('row', 'before');
    expect(ctl.selection.active.row).toBe(8);
    expect(ctl.engine.workbook.style(ctl.sheet, 8, 0)?.bold).toBeUndefined();
    expect(format(ctl, 8, 3)).toBe(EUR);
    expect(formula(ctl, 9, 3)).toBe('SUM(D4:D9)');
  });

  it('is in what reads the whole table, not in a total "so far" that stops at its own row', () => {
    const ctl = make();
    ctl.setInput(2, 5, 'So far');
    ctl.setInput(2, 6, 'Share');
    for (let row = 3; row <= 7; row++) {
      ctl.setInput(row, 5, `=SUM($D$4:D${row + 1})`);
      ctl.setInput(row, 6, `=D${row + 1}/SUM(D$4:D$8)`);
    }
    // A sum of its own next to the table, on the row of its last bill.
    ctl.setInput(7, 8, '=SUM(D4:D8)');
    ctl.select(cellSelection(8, 0));
    ctl.insertDims('row', 'before');
    ctl.setInput(8, 3, '1000');
    expect(formula(ctl, 7, 5)).toBe('SUM($D$4:D8)');
    expect(value(ctl, 7, 5)).toBe(240);
    expect(formula(ctl, 3, 6)).toBe('D4/SUM(D$4:D$9)');
    expect(formula(ctl, 7, 6)).toBe('D8/SUM(D$4:D$9)');
    expect(formula(ctl, 7, 8)).toBe('SUM(D4:D9)');
    expect(value(ctl, 9, 3)).toBe(1240);
  });

  it('under the titles takes after the first bill, not the titles', () => {
    const ctl = make();
    ctl.select(cellSelection(2, 0));
    ctl.insertDims('row', 'after');
    expect(ctl.engine.workbook.style(ctl.sheet, 3, 0)?.bold).toBeUndefined();
    expect(format(ctl, 3, 3)).toBe(EUR);
    expect(ctl.validationAt(3, 4)?.id).toBe('paid');
    // Relative references of a rule are read from the first cell of its first range, which stays where it was.
    expect(ctl.sheet.conditionalFormats[0]!.ranges[0]).toEqual({ r1: 4, c1: 4, r2: 8, c2: 4 });
  });

  it('under the total is an empty row', () => {
    const ctl = make();
    ctl.select(cellSelection(8, 0));
    ctl.insertDims('row', 'after');
    expect(ctl.engine.workbook.style(ctl.sheet, 9, 0)?.bold).toBeUndefined();
    expect(format(ctl, 9, 3)).toBeUndefined();
    expect(formula(ctl, 8, 3)).toBe('SUM(D4:D8)');
  });

  it('selects as many whole rows and columns as were added after the selection', () => {
    const ctl = make();
    ctl.select({ ranges: [wholeRows(4, 5)], active: { row: 4, col: 0 }, anchor: { row: 4, col: 0 } });
    ctl.insertDims('row', 'after');
    expect(ctl.selection.ranges).toEqual([wholeRows(6, 7)]);
    ctl.select(cellSelection(2, 3));
    ctl.insertDims('col', 'after');
    expect(ctl.selection.active).toEqual({ row: 2, col: 4 });
    expect(ctl.engine.workbook.style(ctl.sheet, 2, 4)?.bold).toBe(true);
  });

  it('joins the filter of the table', () => {
    const ctl = make();
    ctl.select(cellSelection(3, 0));
    toggleFilter(ctl);
    expect(ctl.sheet.filter?.range).toEqual({ r1: 2, c1: 0, r2: 7, c2: 4 });
    ctl.select(cellSelection(7, 0));
    ctl.insertDims('row', 'after');
    expect(ctl.sheet.filter?.range.r2).toBe(8);
  });
});

describe('the total under a table', () => {
  it('stays at the bottom when the table is sorted', () => {
    const ctl = make();
    ctl.select(cellSelection(3, 3));
    expect(sortByColumn(ctl, 3, true)).toBeNull();
    expect(column(ctl, 3, 3, 8)).toEqual([100, 60, 40, 25, 15, 240]);
    // Also when it was selected along.
    pick(ctl, { r1: 2, c1: 0, r2: 8, c2: 4 });
    expect(sortByColumn(ctl, 3, false)).toBeNull();
    expect(column(ctl, 3, 3, 8)).toEqual([15, 25, 40, 60, 100, 240]);
  });

  it('lets a tall row go along with its wrapped text', () => {
    const ctl = make();
    ctl.autoFit = (row) => (ctl.cellStyle(row, 1)?.wrap === 'wrap' ? 60 : null);
    ctl.select(cellSelection(4, 1));
    ctl.format({ wrap: 'wrap' });
    ctl.resize('row', [7], 35);
    expect([3, 4, 5, 6, 7].map((r) => ctl.sheet.rows.storedSize(r))).toEqual([undefined, 60, undefined, undefined, 35]);
    ctl.select(cellSelection(3, 3));
    sortByColumn(ctl, 3, true);
    expect(value(ctl, 5, 1)).toBe('Total Energies');
    expect([3, 4, 5, 6, 7].map((r) => ctl.sheet.rows.storedSize(r))).toEqual([undefined, undefined, 60, undefined, 35]);
    ctl.undo();
    expect([3, 4, 5, 6, 7].map((r) => ctl.sheet.rows.storedSize(r))).toEqual([undefined, 60, undefined, undefined, 35]);
  });

  it('is no part of the table a filter, chart or pivot table takes', () => {
    const ctl = make();
    ctl.select(cellSelection(4, 1));
    expect(selectedTable(ctl)).toEqual({ r1: 2, c1: 0, r2: 7, c2: 4 });
    expect(chartRange(ctl)).toEqual({ r1: 2, c1: 0, r2: 7, c2: 4 });
    // A supplier called Total Energies on the last row is not a total.
    ctl.setInput(7, 1, 'Total Energies');
    expect(selectedTable(ctl).r2).toBe(7);
  });

  it('does not make a pivot table start with the sum of the dates', () => {
    const ctl = make();
    const source = { sheetId: ctl.activeSheetId, range: { r1: 2, c1: 0, r2: 7, c2: 4 } };
    expect(createPivotTable(ctl, source, null, 'Pivot table')).toBeNull();
    expect(formula(ctl, 0, 0)).toBe('PIVOT(Sheet1!$A$3:$E$8,"Supplier","","SUM:Amount")');
    // What the formula bar shows for a cell the table fills.
    expect(ctl.barText(1, 0)).toBe('Bol');
    expect(ctl.barText(1, 1)).toBe('25');
    expect(ctl.barText(40, 1)).toBe('');
  });
});

describe('the format of a formula', () => {
  it('follows the cells the result comes from', () => {
    const ctl = make();
    const typed = (text: string) => {
      ctl.setInput(20, 6, '');
      ctl.select(cellSelection(20, 6));
      ctl.clearFormatting();
      ctl.setInput(20, 6, text);
      return format(ctl, 20, 6);
    };
    expect(typed('=SUM(D4:D8)')).toBe(EUR);
    expect(typed('=SUMIF(C4:C8,"Phone",D4:D8)')).toBe(EUR);
    expect(typed('=SUMIFS(D3:D8,C3:C8,"Phone")')).toBe(EUR);
    expect(typed('=SUBTOTAL(9,D4:D8)')).toBe(EUR);
    expect(typed('=ROUND(D4*21%,2)')).toBe(EUR);
    expect(typed('=D4/2')).toBe(EUR);
    expect(typed('=D4/D5')).toBeUndefined();
    expect(typed('=COUNT(D4:D8)')).toBeUndefined();
    expect(typed('=A4+7')).toBeUndefined();
    ctl.addSheet();
    ctl.setInput(0, 0, '=SUM(Sheet1!D4:D8)');
    expect(format(ctl, 0, 0)).toBe(EUR);
  });

  it('is there for a sum put under a selection', () => {
    const ctl = make();
    ctl.select(cellSelection(8, 3));
    ctl.clearContents();
    ctl.clearFormatting();
    pick(ctl, { r1: 3, c1: 3, r2: 7, c2: 3 });
    ctl.insertFunction('SUM');
    expect(ctl.displayText(8, 3).text).toBe('€240.00');
  });
});

describe('a formula that points at another sheet', () => {
  it('goes on while the other sheet shows, and ends on its own', () => {
    const ctl = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    const second = ctl.activeSheetId;
    ctl.select(cellSelection(2, 2));
    ctl.beginEdit({ text: '=' });
    ctl.openTab(first);
    expect(ctl.activeSheetId).toBe(first);
    expect(ctl.editing).toMatchObject({ sheetId: second, row: 2, col: 2, text: '=' });
    expect(ctl.editSheetName).toBe('Sheet2');
    ctl.updateEdit('=Sheet1!D4');
    handleEditKey(ctl, key('Enter'));
    expect(ctl.activeSheetId).toBe(second);
    expect(formula(ctl, 2, 2)).toBe('Sheet1!D4');
    expect(ctl.selection.active).toEqual({ row: 3, col: 2 });
    expect(value(ctl, 2, 2)).toBe(100);
  });

  it('is dropped by Escape, back on its sheet, and committed by a click on a cell of the other one', () => {
    const ctl = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    const second = ctl.activeSheetId;
    ctl.beginEdit({ text: '=' });
    ctl.openTab(first);
    handleEditKey(ctl, key('Escape'));
    expect([ctl.activeSheetId, ctl.editing, value(ctl, 0, 0)]).toEqual([second, null, null]);
    ctl.beginEdit({ text: '=Sheet1!D5' });
    ctl.openTab(first);
    expect(ctl.commitAndStay()).toBe(true);
    expect(ctl.activeSheetId).toBe(first);
    expect(ctl.engine.getCell(second, 0, 0)?.f).toBe('Sheet1!D5');
  });

  it('ends other edits: text is written before the other sheet opens', () => {
    const ctl = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    const second = ctl.activeSheetId;
    ctl.beginEdit({ text: 'Note' });
    ctl.openTab(first);
    expect(ctl.editing).toBeNull();
    expect(ctl.engine.getValue(second, 0, 0)).toBe('Note');
  });

  it('goes with its sheet when that is deleted', () => {
    const ctl = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    const second = ctl.activeSheetId;
    ctl.beginEdit({ text: '=' });
    ctl.openTab(first);
    ctl.deleteSheet(second);
    expect([ctl.activeSheetId, ctl.editing]).toEqual([first, null]);
  });
});

describe('alignment shortcuts', () => {
  it('Ctrl+Shift+R aligns right and fills nothing', () => {
    const ctl = make();
    pick(ctl, { r1: 3, c1: 1, r2: 3, c2: 2 });
    expect(handleGridKey(ctl, key('R', { ctrlKey: true, shiftKey: true }), 20)).toBe(true);
    expect([value(ctl, 3, 1), value(ctl, 3, 2)]).toEqual(['KPN', 'Phone']);
    expect(ctl.engine.workbook.style(ctl.sheet, 3, 2)?.hAlign).toBe('right');
    expect(handleGridKey(ctl, key('D', { ctrlKey: true, shiftKey: true }), 20)).toBe(false);
    expect(handleGridKey(ctl, key('r', { ctrlKey: true }), 20)).toBe(true);
    expect(value(ctl, 3, 2)).toBe('KPN');
  });
});
