import { describe, expect, it, vi } from 'vitest';
import { applyOp, EN_LOCALE, MAX_ROWS, NL_LOCALE, type Op } from '@weldsuite/sheets-engine';
import { copySelection, parseHtmlTable, parseTsv, pasteInto } from './clipboard';
import {
  acceptsReference,
  applySuggestion,
  argumentCounts,
  callAt,
  closeOpenParens,
  formulaSuggestions,
  functionPrefixAt,
  referenceText,
  refsInEdit,
  signatureTokens,
  type SuggestionMatch,
} from './formula-edit';
import { handleEditKey, handleGridKey, type KeyInput } from './keyboard';
import { cellSelection, wholeColumns, wholeRows } from './selection';
import { adjustDecimals, SheetController } from './sheet-controller';

const names = (match: SuggestionMatch | null) => match?.items.map((s) => s.name) ?? [];

function make(locale: 'en' | 'nl' = 'en') {
  const onOp = vi.fn();
  const ctl = new SheetController(null, {
    locale: locale === 'nl' ? NL_LOCALE : EN_LOCALE,
    formulaLocale: { decimal: locale === 'nl' ? ',' : '.' },
    onOp,
  });
  return { ctl, onOp };
}

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

const value = (ctl: SheetController, row: number, col: number) => ctl.engine.getValue(ctl.activeSheetId, row, col);

describe('SheetController input', () => {
  it('shows a long number with all its digits, so that editing it loses none', () => {
    const { ctl } = make('nl');
    for (const [row, text] of ['4006381333931', '-4006381333931', '9007199254740991', '123456789012,75', '0,1', '7%'].entries()) {
      ctl.setInput(row, 0, text);
      expect(ctl.inputText(row, 0)).toBe(text);
      expect(ctl.barText(row, 0)).toBe(text);
    }
    ctl.beginEdit();
    ctl.updateEdit(`${ctl.editing!.text}0`);
    ctl.commitEdit();
    expect(value(ctl, 0, 0)).toBe(40063813339310);
  });

  it('parses typed values, formulas and implied formats', () => {
    const { ctl, onOp } = make();
    ctl.setInput(0, 0, '12');
    ctl.setInput(1, 0, '30%');
    ctl.setInput(2, 0, '=A1*A2');
    expect(value(ctl, 0, 0)).toBe(12);
    expect(value(ctl, 1, 0)).toBe(0.3);
    expect(ctl.activeStyle()).toEqual({});
    expect(ctl.engine.workbook.style(ctl.sheet, 1, 0)?.numFmt).toBe('0%');
    expect(value(ctl, 2, 0)).toBeCloseTo(3.6);
    expect(ctl.displayText(1, 0).text).toBe('30%');
    expect(onOp).toHaveBeenCalledTimes(3);
  });

  it('shows =TODAY() and the other date functions as a date, =NOW() with the time', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '=TODAY()');
    ctl.setInput(1, 0, '=now()');
    ctl.setInput(2, 0, '=DATE(2026,11,17)');
    ctl.setInput(3, 0, '=A3+1');
    const numFmt = (row: number) => ctl.engine.workbook.style(ctl.sheet, row, 0)?.numFmt;
    expect(numFmt(0)).toBe('m/d/yyyy');
    expect(numFmt(1)).toBe('m/d/yyyy h:mm:ss');
    expect(ctl.displayText(2, 0).text).toBe('11/17/2026');
    expect(numFmt(3)).toBeUndefined();
  });

  it('shows the input text back in the editing locale', () => {
    const { ctl } = make('nl');
    ctl.setInput(0, 0, '1,5');
    ctl.setInput(0, 1, '=ROUND(A1*2,5;1)');
    expect(value(ctl, 0, 0)).toBe(1.5);
    expect(ctl.engine.getCell(ctl.activeSheetId, 0, 1)?.f).toBe('ROUND(A1*2.5,1)');
    expect(ctl.inputText(0, 1)).toBe('=ROUND(A1*2,5;1)');
    expect(ctl.inputText(0, 0)).toBe('1,5');
    ctl.setInput(1, 0, "'=not a formula");
    expect(value(ctl, 1, 0)).toBe('=not a formula');
    expect(ctl.inputText(1, 0)).toBe("'=not a formula");
  });

  it('edits through beginEdit / commitEdit and undoes', () => {
    const { ctl } = make();
    ctl.beginEdit({ text: 'hello' });
    expect(ctl.editing?.replace).toBe(true);
    ctl.commitEdit();
    expect(value(ctl, 0, 0)).toBe('hello');
    ctl.undo();
    expect(value(ctl, 0, 0)).toBeNull();
    ctl.redo();
    expect(value(ctl, 0, 0)).toBe('hello');
  });

  it('ignores edits, undo and editing in read-only mode', () => {
    const { ctl, onOp } = make();
    ctl.setInput(0, 0, '1');
    ctl.setReadOnly(true);
    ctl.setInput(0, 0, '2');
    ctl.clearContents();
    ctl.undo();
    ctl.beginEdit({ text: 'x' });
    expect(ctl.editing).toBeNull();
    expect(value(ctl, 0, 0)).toBe(1);
    expect(onOp).toHaveBeenCalledTimes(1);
    ctl.setReadOnly(false);
    ctl.setInput(0, 0, '3');
    expect(value(ctl, 0, 0)).toBe(3);
  });

  it('does not write when an edit is committed unchanged', () => {
    const { ctl, onOp } = make();
    ctl.beginEdit();
    ctl.commitEdit();
    expect(onOp).not.toHaveBeenCalled();
  });

  it('fills a selection with ctrl+enter, moving relative references', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1');
    ctl.setInput(1, 0, '2');
    ctl.select({ ranges: [{ r1: 0, c1: 1, r2: 1, c2: 1 }], active: { row: 0, col: 1 }, anchor: { row: 0, col: 1 } });
    ctl.fillSelection('=A1*10');
    expect(value(ctl, 0, 1)).toBe(10);
    expect(value(ctl, 1, 1)).toBe(20);
  });
});

describe('SheetController formatting and structure', () => {
  it('notes when someone moves, not when they only stretch a selection', () => {
    const { ctl } = make();
    const peer = (row: number, ranges = [{ r1: row, c1: 0, r2: row, c2: 0 }], editing = false) => ({
      clientId: 'c1',
      userId: 'u1',
      name: 'Anna',
      color: '#dc2626',
      canEdit: true,
      presence: { sheetId: ctl.activeSheetId, active: { row, col: 0 }, ranges, editing },
    });
    ctl.setPeers([peer(2)], 1000);
    expect(ctl.peerMovedAt('c1')).toBe(1000);
    ctl.setPeers([peer(2, [{ r1: 2, c1: 0, r2: 5, c2: 3 }])], 2000);
    expect(ctl.peerMovedAt('c1')).toBe(1000);
    ctl.setPeers([peer(2, undefined, true)], 3000);
    expect(ctl.peerMovedAt('c1')).toBe(3000);
    ctl.setPeers([peer(4)], 4000);
    expect(ctl.peerMovedAt('c1')).toBe(4000);
    ctl.setPeers([], 5000);
    expect(ctl.peerMovedAt('c1')).toBeUndefined();
  });

  it('drops an open edit when its sheet is deleted', () => {
    const { ctl } = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    const second = ctl.engine.workbook.sheets[1]!.id;
    ctl.setActiveSheet(second);
    ctl.select(cellSelection(2, 1));
    ctl.beginEdit({ text: 'abc' });
    ctl.deleteSheet(second);
    expect(ctl.activeSheetId).toBe(first);
    expect(ctl.editing).toBeNull();
    ctl.commitEdit();
    expect(value(ctl, 2, 1)).toBeNull();
  });

  it('clears formatting kept on whole columns and rows', () => {
    const { ctl } = make();
    ctl.select({ ranges: [wholeColumns(0, 0)], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.toggle('bold');
    expect(ctl.engine.workbook.style(ctl.sheet, 5, 0)?.bold).toBe(true);
    ctl.clearFormatting();
    expect(ctl.engine.workbook.style(ctl.sheet, 5, 0)?.bold).toBeUndefined();
    expect(ctl.sheet.cols.styles.size).toBe(0);

    ctl.select({ ranges: [wholeRows(2, 3)], active: { row: 2, col: 0 }, anchor: { row: 2, col: 0 } });
    ctl.toggle('italic');
    expect(ctl.sheet.rows.styles.size).toBe(2);
    ctl.clearFormatting();
    expect(ctl.sheet.rows.styles.size).toBe(0);
    ctl.undo();
    expect(ctl.sheet.rows.styles.size).toBe(2);
  });

  it('toggles bold from the active cell and changes decimals', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1.5');
    ctl.toggle('bold');
    expect(ctl.activeStyle().bold).toBe(true);
    ctl.toggle('bold');
    expect(ctl.activeStyle().bold).toBeUndefined();
    ctl.changeDecimals(1);
    expect(ctl.activeStyle().numFmt).toBe('0.00');
    ctl.changeDecimals(-1);
    ctl.changeDecimals(-1);
    expect(ctl.activeStyle().numFmt).toBe('0');
  });

  it('adjusts decimals in every section and skips quoted text', () => {
    expect(adjustDecimals('#,##0.00', 1)).toBe('#,##0.000');
    expect(adjustDecimals('0', 1)).toBe('0.0');
    expect(adjustDecimals('0.0', -1)).toBe('0');
    expect(adjustDecimals('"€ "#,##0.00;"€ -"#,##0.00', -1)).toBe('"€ "#,##0.0;"€ -"#,##0.0');
    expect(adjustDecimals('[Red]0.00%', 1)).toBe('[Red]0.000%');
  });

  it('sets outer borders on the edges only', () => {
    const { ctl } = make();
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 2, c2: 2 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.setBorders('outer');
    const style = (r: number, c: number) => ctl.engine.workbook.style(ctl.sheet, r, c) ?? {};
    expect(style(0, 0).borderTop).toBeDefined();
    expect(style(0, 0).borderLeft).toBeDefined();
    expect(style(1, 1)).toEqual({});
    expect(style(2, 2).borderBottom).toBeDefined();
    ctl.setBorders('none');
    expect(style(0, 0).borderTop).toBeUndefined();
  });

  it('merges keeping the top-left value, and unmerges', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'keep');
    ctl.setInput(1, 1, 'gone');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 1 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.toggleMerge();
    expect(ctl.sheet.merges).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
    expect(value(ctl, 1, 1)).toBeNull();
    ctl.toggleMerge();
    expect(ctl.sheet.merges).toEqual([]);
  });

  it('inserts and deletes rows around the selection', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1');
    ctl.setInput(1, 0, '=A1+1');
    ctl.select(cellSelection(1, 0));
    ctl.insertDims('row', 'before');
    expect(value(ctl, 2, 0)).toBe(2);
    expect(ctl.engine.getCell(ctl.activeSheetId, 2, 0)?.f).toBe('A1+1');
    ctl.select(cellSelection(0, 0));
    ctl.deleteDims('row');
    expect(ctl.engine.getCell(ctl.activeSheetId, 1, 0)?.f).toBe('#REF!+1');
    ctl.undo();
    expect(ctl.engine.getCell(ctl.activeSheetId, 2, 0)?.f).toBe('A1+1');
  });

  it('writes =SUM(range) below a selected column', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '2');
    ctl.setInput(1, 0, '3');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 0 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.insertFunction('SUM');
    expect(value(ctl, 2, 0)).toBe(5);
    expect(ctl.selection.active).toEqual({ row: 2, col: 0 });
  });

  it('suggests the numbers above (else left of) the cell for a function on one cell', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'Total');
    ctl.setInput(1, 0, '2');
    ctl.setInput(2, 0, '3');
    ctl.setInput(3, 0, '4');
    ctl.select(cellSelection(4, 0));
    ctl.insertFunction('SUM');
    expect(ctl.editing?.text).toBe('=SUM(A2:A4)');
    ctl.cancelEdit();
    ctl.setInput(6, 0, '1');
    ctl.setInput(6, 1, '2');
    ctl.select(cellSelection(6, 2));
    ctl.insertFunction('AVERAGE');
    expect(ctl.editing?.text).toBe('=AVERAGE(A7:B7)');
    ctl.cancelEdit();
    ctl.select(cellSelection(10, 5));
    ctl.insertFunction('SUM');
    expect(ctl.editing?.text).toBe('=SUM(');
  });

  it('gives a SUM over formatted cells the format of the range', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '2');
    ctl.setInput(1, 0, '3');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 0 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.format({ numFmt: '#,##0.00' });
    ctl.setInput(2, 0, '=SUM(A1:A2)');
    expect(ctl.engine.workbook.style(ctl.sheet, 2, 0)?.numFmt).toBe('#,##0.00');
    ctl.setInput(3, 0, '=SUM(A1:A2)+1');
    expect(ctl.engine.workbook.style(ctl.sheet, 3, 0)?.numFmt).toBeUndefined();
    ctl.setInput(4, 0, '=MAX(A1)');
    expect(ctl.engine.workbook.style(ctl.sheet, 4, 0)?.numFmt).toBe('#,##0.00');
  });

  it('adds, renames, duplicates and deletes sheets', () => {
    const { ctl } = make();
    const first = ctl.activeSheetId;
    ctl.addSheet();
    expect(ctl.engine.workbook.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Sheet2']);
    expect(ctl.renameSheet(ctl.activeSheetId, 'Sheet1')).toBe(false);
    expect(ctl.renameSheet(ctl.activeSheetId, 'Data')).toBe(true);
    ctl.setInput(0, 0, '7');
    ctl.setActiveSheet(first);
    ctl.setInput(0, 0, '=Data!A1*2');
    expect(value(ctl, 0, 0)).toBe(14);
    ctl.duplicateSheet(first);
    expect(ctl.sheet.name).toBe('Sheet1 copy');
    ctl.deleteSheet(ctl.activeSheetId);
    expect(ctl.engine.workbook.sheets).toHaveLength(2);
  });
});

describe('navigation and keys', () => {
  it('jumps to the edge of data with ctrl+arrow', () => {
    const { ctl } = make();
    for (const r of [0, 1, 2, 6]) ctl.setInput(r, 0, String(r));
    ctl.select(cellSelection(0, 0));
    handleGridKey(ctl, key('ArrowDown', { ctrlKey: true }), 20);
    expect(ctl.selection.active.row).toBe(2);
    handleGridKey(ctl, key('ArrowDown', { ctrlKey: true }), 20);
    expect(ctl.selection.active.row).toBe(6);
    handleGridKey(ctl, key('ArrowDown', { ctrlKey: true }), 20);
    expect(ctl.selection.active.row).toBe(ctl.sheet.rowCount - 1);
  });

  it('extends with shift+arrow and walks a selection with Tab', () => {
    const { ctl } = make();
    handleGridKey(ctl, key('ArrowRight', { shiftKey: true }), 20);
    handleGridKey(ctl, key('ArrowDown', { shiftKey: true }), 20);
    expect(ctl.selection.ranges).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
    handleGridKey(ctl, key('Tab'), 20);
    handleGridKey(ctl, key('Tab'), 20);
    expect(ctl.selection.active).toEqual({ row: 1, col: 0 });
  });

  it('commits on Enter and cancels on Escape', () => {
    const { ctl } = make();
    ctl.beginEdit({ text: '5' });
    expect(handleEditKey(ctl, key('Enter'))).toBe(true);
    expect(value(ctl, 0, 0)).toBe(5);
    expect(ctl.selection.active).toEqual({ row: 1, col: 0 });
    ctl.beginEdit({ text: 'x' });
    handleEditKey(ctl, key('Escape'));
    expect(value(ctl, 1, 0)).toBeNull();
  });

  it('commits typed-over cells on arrows but keeps arrows inside formulas', () => {
    const { ctl } = make();
    ctl.beginEdit({ text: '1' });
    expect(handleEditKey(ctl, key('ArrowRight'))).toBe(true);
    expect(value(ctl, 0, 0)).toBe(1);
    ctl.beginEdit({ text: '=A1' });
    expect(handleEditKey(ctl, key('ArrowRight'))).toBe(false);
  });

  it('undoes with ctrl+z and clears with Delete', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'x');
    handleGridKey(ctl, key('Delete'), 20);
    expect(value(ctl, 0, 0)).toBeNull();
    handleGridKey(ctl, key('z', { ctrlKey: true }), 20);
    expect(value(ctl, 0, 0)).toBe('x');
  });
});

describe('clipboard', () => {
  it('parses TSV with quoted fields', () => {
    expect(parseTsv('a\tb\n"c\td"\t"e ""q"""\n')).toEqual([
      ['a', 'b'],
      ['c\td', 'e "q"'],
    ]);
    expect(parseTsv('')).toEqual([]);
  });

  it('parses an HTML table', () => {
    expect(parseHtmlTable('<table><tr><td>1</td><td colspan="2">x</td></tr><tr><th>a</th></tr></table>')).toEqual([
      ['1', 'x', ''],
      ['a'],
    ]);
  });

  it('keeps the columns beside a cell merged down', () => {
    expect(parseHtmlTable('<table><tr><td rowspan="2" colspan="2">m</td><td>b</td></tr><tr><td>c</td></tr><tr><td>d</td></tr></table>')).toEqual([
      ['m', '', 'b'],
      ['', '', 'c'],
      ['d'],
    ]);
  });

  it('reads line breaks in a cell, but not those of the HTML source or of a table inside it', () => {
    expect(parseHtmlTable('<table><tr><td>one<br>two\n   words</td><td><p>a</p><p>b</p></td><td><table><tr><td>in</td></tr></table></td></tr></table>')).toEqual([
      ['one\ntwo words', 'a\nb', 'in'],
    ]);
  });

  /** A1:B1 holding 1 and =A1*2, copied. */
  const copiedRow = () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1');
    ctl.setInput(0, 1, '=A1*2');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    return { ctl, payload: copySelection(ctl) };
  };
  const block = (r1: number, c1: number, r2: number, c2: number) => ({ ranges: [{ r1, c1, r2, c2 }], active: { row: r1, col: c1 }, anchor: { row: r1, col: c1 } });

  it('repeats a copied block over a selection it fits into', () => {
    const { ctl, payload } = copiedRow();
    ctl.select(block(2, 0, 4, 3));
    pasteInto(ctl, payload.text, payload.html);
    for (const row of [2, 3, 4]) {
      expect(ctl.engine.getCell(ctl.activeSheetId, row, 1)?.f).toBe(`A${row + 1}*2`);
      expect(ctl.engine.getCell(ctl.activeSheetId, row, 3)?.f).toBe(`C${row + 1}*2`);
    }
    expect(ctl.selection.ranges[0]).toEqual({ r1: 2, c1: 0, r2: 4, c2: 3 });
  });

  it('repeats a copied row down a single selected column', () => {
    const { ctl, payload } = copiedRow();
    ctl.select(block(2, 0, 3, 0));
    pasteInto(ctl, payload.text, payload.html);
    expect(value(ctl, 3, 0)).toBe(1);
    expect(value(ctl, 3, 1)).toBe(2);
    expect(value(ctl, 4, 0)).toBeNull();
  });

  it('pastes once where the block does not fit, or was cut', () => {
    const { ctl, payload } = copiedRow();
    ctl.select(block(2, 0, 3, 2));
    pasteInto(ctl, payload.text, payload.html);
    expect(value(ctl, 2, 1)).toBe(2);
    expect(value(ctl, 3, 0)).toBeNull();

    ctl.select(block(0, 0, 0, 1));
    const cut = copySelection(ctl, true);
    ctl.select(block(5, 0, 6, 1));
    pasteInto(ctl, cut.text, cut.html);
    expect(value(ctl, 5, 0)).toBe(1);
    expect(value(ctl, 6, 0)).toBeNull();
  });

  it('pastes a copied column into a whole selected column once', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'a');
    ctl.setInput(1, 0, 'b');
    const last = ctl.sheet.rowCount - 1;
    ctl.select(block(0, 0, last, 0));
    const payload = copySelection(ctl);
    ctl.select(block(0, 2, last, 2));
    pasteInto(ctl, payload.text, payload.html);
    expect(value(ctl, 1, 2)).toBe('b');
    expect(value(ctl, 2, 2)).toBeNull();
  });

  it('repeats text from elsewhere too', () => {
    const { ctl } = make();
    ctl.select(block(0, 0, 3, 1));
    pasteInto(ctl, 'x\ty', null);
    expect(value(ctl, 3, 1)).toBe('y');
  });

  it('copies and pastes inside WeldSheets with relative formulas and styles', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1');
    ctl.setInput(0, 1, '=A1*2');
    ctl.select(cellSelection(0, 1));
    ctl.toggle('bold');
    const payload = copySelection(ctl);
    expect(payload.text).toBe('2');
    ctl.setInput(4, 0, '10');
    ctl.select(cellSelection(4, 1));
    pasteInto(ctl, payload.text, payload.html);
    expect(ctl.engine.getCell(ctl.activeSheetId, 4, 1)?.f).toBe('A5*2');
    expect(value(ctl, 4, 1)).toBe(20);
    expect(ctl.activeStyle().bold).toBe(true);
  });

  it('pastes external text, parsing numbers and dates', () => {
    const { ctl } = make();
    pasteInto(ctl, 'Name\tAmount\nAcme\t1,250.50\n', null);
    expect(value(ctl, 0, 1)).toBe('Amount');
    expect(value(ctl, 1, 1)).toBe(1250.5);
  });

  it('pastes a cut from another spreadsheet as a copy instead of failing', () => {
    const source = make().ctl;
    source.setInput(0, 0, 'from A');
    const payload = copySelection(source, true);
    const target = make().ctl;
    target.select(cellSelection(2, 2));
    pasteInto(target, payload.text, payload.html);
    expect(value(target, 2, 2)).toBe('from A');
    expect(value(source, 0, 0)).toBe('from A');
  });

  it('pastes a cut as a copy when its source sheet was deleted', () => {
    const { ctl } = make();
    ctl.addSheet();
    ctl.setInput(0, 0, 'x');
    const payload = copySelection(ctl, true);
    const doomed = ctl.activeSheetId;
    ctl.setActiveSheet(ctl.engine.workbook.sheets[0]!.id);
    ctl.deleteSheet(doomed);
    pasteInto(ctl, payload.text, null);
    expect(value(ctl, 0, 0)).toBe('x');
  });

  it('moves content on cut and paste', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'moved');
    const payload = copySelection(ctl, true);
    ctl.select(cellSelection(3, 3));
    pasteInto(ctl, payload.text, null);
    expect(value(ctl, 0, 0)).toBeNull();
    expect(value(ctl, 3, 3)).toBe('moved');
  });

  it('grows the sheet to fit a paste past its last row and column, undone with it', () => {
    const { ctl, onOp } = make();
    const { rowCount, colCount } = ctl.sheet;
    ctl.select(cellSelection(rowCount - 1, colCount - 1));
    pasteInto(ctl, 'a\tb\nc\td\ne\tf\n', null);
    expect(ctl.sheet.rowCount).toBe(rowCount + 2);
    expect(ctl.sheet.colCount).toBe(colCount + 1);
    expect(value(ctl, rowCount + 1, colCount)).toBe('f');
    expect(onOp).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'batch' }));
    ctl.undo();
    expect(ctl.sheet.rowCount).toBe(rowCount);
    expect(ctl.sheet.colCount).toBe(colCount);
  });

  it('grows the sheet for a copy pasted inside WeldSheets past its last row', () => {
    const { ctl } = make();
    const rowCount = ctl.sheet.rowCount;
    ctl.setInput(0, 0, '1');
    ctl.setInput(1, 0, '=A1+1');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 0 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    const payload = copySelection(ctl);
    ctl.select(cellSelection(rowCount - 1, 0));
    pasteInto(ctl, payload.text, payload.html);
    expect(ctl.sheet.rowCount).toBe(rowCount + 1);
    expect(ctl.engine.getCell(ctl.activeSheetId, rowCount, 0)?.f).toBe(`A${rowCount}+1`);
  });

  it('leaves the grid size alone for a paste that fits', () => {
    const { ctl, onOp } = make();
    const rowCount = ctl.sheet.rowCount;
    pasteInto(ctl, 'a\tb\n', null);
    expect(ctl.sheet.rowCount).toBe(rowCount);
    expect(onOp).toHaveBeenLastCalledWith(expect.not.objectContaining({ ops: [expect.objectContaining({ type: 'setGridSize' })] }));
  });
});

describe('adding rows at the bottom', () => {
  it('adds empty rows after the last one, undoably', () => {
    const { ctl, onOp } = make();
    const rowCount = ctl.sheet.rowCount;
    ctl.addRows(1000);
    expect(ctl.sheet.rowCount).toBe(rowCount + 1000);
    expect(onOp).toHaveBeenLastCalledWith({ type: 'setGridSize', sheetId: ctl.activeSheetId, rowCount: rowCount + 1000 });
    ctl.setInput(rowCount + 999, 0, 'last');
    expect(value(ctl, rowCount + 999, 0)).toBe('last');
    ctl.undo();
    ctl.undo();
    expect(ctl.sheet.rowCount).toBe(rowCount);
  });

  it('stops at the sheet maximum and ignores nothing to add', () => {
    const { ctl, onOp } = make();
    ctl.addRows(0);
    expect(onOp).not.toHaveBeenCalled();
    ctl.addRows(10_000_000);
    expect(ctl.sheet.rowCount).toBe(MAX_ROWS);
    onOp.mockClear();
    ctl.addRows(1);
    expect(onOp).not.toHaveBeenCalled();
  });

  it('does nothing on a read-only sheet', () => {
    const { ctl } = make();
    const rowCount = ctl.sheet.rowCount;
    ctl.setReadOnly(true);
    ctl.addRows(1000);
    expect(ctl.sheet.rowCount).toBe(rowCount);
  });
});

describe('connected tables on the grid', () => {
  function withTable() {
    const made = make();
    const range = { r1: 2, c1: 1, r2: 5, c2: 3 };
    applyOp(made.ctl.engine, { type: 'patchDataTables', sheetId: made.ctl.activeSheetId, set: [{ id: 'ds1', range }] });
    return { ...made, range };
  }

  it('finds the table a cell is in and selects all of it', () => {
    const { ctl, range } = withTable();
    expect(ctl.dataTableAt(3, 2)?.id).toBe('ds1');
    expect(ctl.dataTableAt(6, 2)).toBeUndefined();
    ctl.selectDataTable('ds1');
    expect(ctl.selection.ranges).toEqual([range]);
    expect(ctl.selection.active).toEqual({ row: 2, col: 1 });
  });

  it('hands a table action to the data panel once, and opens it', () => {
    const { ctl } = withTable();
    ctl.requestTableAction('ds1', 'refresh');
    expect(ctl.panel).toBe('data');
    expect(ctl.takeTableRequest()).toEqual({ id: 'ds1', action: 'refresh' });
    expect(ctl.takeTableRequest()).toBeNull();
    ctl.setReadOnly(true);
    ctl.requestTableAction('ds1', 'disconnect');
    expect(ctl.tableRequest).toBeNull();
  });

  it('puts the sheet filter on the table header and takes it off again', () => {
    const { ctl, range } = withTable();
    ctl.toggleTableFilter('ds1');
    expect(ctl.sheet.filter).toEqual({ range, columns: [] });
    expect(ctl.tableFiltered('ds1')).toBe(true);
    ctl.toggleTableFilter('ds1');
    expect(ctl.sheet.filter).toBeNull();
    expect(ctl.tableFiltered('ds1')).toBe(false);
  });
});

describe('conditional formatting preview', () => {
  const rule = (id: string, fill: string, min: number) => ({
    id,
    order: 0,
    ranges: [{ r1: 0, c1: 0, r2: 2, c2: 0 }],
    rule: { type: 'condition' as const, condition: { type: 'greater' as const, value: min }, style: { fill } },
  });

  it('shows a rule being edited before it is saved, and drops it', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '5');
    ctl.setInput(1, 0, '1');
    expect(ctl.conditionalStyle(0, 0)).toBeUndefined();
    const seen = vi.fn();
    ctl.subscribe(seen);
    ctl.setPreviewRule(rule('r1', '#ff0000', 2));
    expect(seen).toHaveBeenCalled();
    expect(ctl.conditionalStyle(0, 0)).toEqual({ fill: '#ff0000' });
    expect(ctl.conditionalStyle(1, 0)).toBeUndefined();
    expect(ctl.sheet.conditionalFormats).toHaveLength(0);
    ctl.setPreviewRule(null);
    expect(ctl.conditionalStyle(0, 0)).toBeUndefined();
  });

  it('stands in for the saved rule it edits', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '5');
    ctl.apply({ type: 'patchConditionalFormats', sheetId: ctl.activeSheetId, set: [rule('r1', '#00ff00', 2)] });
    expect(ctl.conditionalStyle(0, 0)).toEqual({ fill: '#00ff00' });
    ctl.setPreviewRule(rule('r1', '#0000ff', 9));
    expect(ctl.conditionalStyle(0, 0)).toBeUndefined();
    ctl.setPreviewRule(rule('r1', '#0000ff', 1));
    expect(ctl.conditionalStyle(0, 0)).toEqual({ fill: '#0000ff' });
    ctl.setPreviewRule(null);
    expect(ctl.conditionalStyle(0, 0)).toEqual({ fill: '#00ff00' });
  });
});

describe('formula editing helpers', () => {
  it('knows where a clicked cell may be inserted', () => {
    expect(acceptsReference('=SUM(', 5)).toBe(true);
    expect(acceptsReference('=A1+', 4)).toBe(true);
    expect(acceptsReference('=A1', 3)).toBe(false);
    expect(acceptsReference('hello', 5)).toBe(false);
  });

  it('formats references, qualifying other sheets', () => {
    expect(referenceText({ r1: 0, c1: 0, r2: 2, c2: 1 }, 'Sheet1', 'Sheet1')).toBe('A1:B3');
    expect(referenceText({ r1: 4, c1: 2, r2: 4, c2: 2 }, 'Q1 data', 'Sheet1')).toBe("'Q1 data'!C5");
  });

  it('finds references to highlight, with a stable colour per reference', () => {
    const refs = refsInEdit('=A1+B2:C3+A1+Other!D4', 'Sheet1', { decimal: '.' });
    expect(refs.map((r) => r.colorIndex)).toEqual([0, 1, 0]);
  });

  it('suggests functions for the name being typed', () => {
    expect(functionPrefixAt('=SU', 3)).toEqual({ start: 1, prefix: 'SU' });
    expect(functionPrefixAt('=A1+xl', 6)).toEqual({ start: 4, prefix: 'xl' });
    expect(functionPrefixAt('=SUM(A1)', 8)).toBeNull();
    expect(names(formulaSuggestions('=xloo', 5))).toEqual(['XLOOKUP']);
  });

  it('lists names that start with the text first, then names that contain it, defined names included', () => {
    expect(names(formulaSuggestions('=lookup', 7))).toEqual(['LOOKUP', 'HLOOKUP', 'VLOOKUP', 'XLOOKUP']);
    expect(names(formulaSuggestions('=SUM(ax', 7, ['Tax', 'Axis', 'Rates']))).toEqual(['Axis', 'MAX', 'MAXA', 'MAXIFS', 'Tax']);
    expect(names(formulaSuggestions('=Rates', 6, ['Rates']))).toEqual([]);
  });

  it('offers the common function first among those that start with the text', () => {
    expect(names(formulaSuggestions('=av', 3)).slice(0, 3)).toEqual(['AVERAGE', 'AVERAGEIF', 'AVERAGEIFS']);
    expect(names(formulaSuggestions('=co', 3)).slice(0, 4)).toEqual(['COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS']);
    expect(names(formulaSuggestions('=s', 2)).slice(0, 3)).toEqual(['SUM', 'SUMIF', 'SUMIFS']);
  });

  it('does not take a cell reference for part of a function name', () => {
    expect(names(formulaSuggestions('=G10', 4))).toEqual([]);
    expect(names(formulaSuggestions('=SUM(A1:G10', 11))).toEqual([]);
    expect(names(formulaSuggestions('=n2', 3))).toEqual([]);
    expect(names(formulaSuggestions('=X2', 3))).toEqual([]);
    // Names that start with it are still offered, but Enter keeps the reference.
    const log = formulaSuggestions('=LOG1', 5)!;
    expect(names(log)).toEqual(['LOG10']);
    expect(log.reference).toBe(true);
    expect(formulaSuggestions('=LOG', 4)!.reference).toBe(false);
  });

  it('puts a taken suggestion in place of the whole word, with one opening parenthesis', () => {
    const match = formulaSuggestions('=A1+vlo', 7)!;
    expect(applySuggestion('=A1+vlo', match, { kind: 'function', name: 'VLOOKUP' })).toEqual({ text: '=A1+VLOOKUP(', caret: 12 });
    const inside = formulaSuggestions('=SU(A1)', 3)!;
    expect(applySuggestion('=SU(A1)', inside, { kind: 'function', name: 'SUM' })).toEqual({ text: '=SUM(A1)', caret: 5 });
    const name = formulaSuggestions('=ta', 3, ['Tax'])!;
    expect(applySuggestion('=ta', name, { kind: 'name', name: 'Tax' })).toEqual({ text: '=Tax', caret: 4 });
  });

  it('finds the call and argument the caret is in', () => {
    const en = { decimal: '.' } as const;
    expect(callAt('=SUM(A1, B', 10, en)).toEqual({ name: 'SUM', start: 1, argIndex: 1 });
    expect(callAt('=IF(A1>0, ROUND(B1, 2', 21, en)).toEqual({ name: 'ROUND', start: 10, argIndex: 1 });
    expect(callAt('=IF(A1>0, ROUND(B1, 2), ', 24, en)).toEqual({ name: 'IF', start: 1, argIndex: 2 });
    expect(callAt('=SUM((A1+B1), ', 14, en)).toEqual({ name: 'SUM', start: 1, argIndex: 1 });
    expect(callAt('=CONCAT("a,b", {1,2}, ', 22, en)).toEqual({ name: 'CONCAT', start: 1, argIndex: 2 });
    expect(callAt("=SUM('a,b'!A1, ", 15, en)).toEqual({ name: 'SUM', start: 1, argIndex: 1 });
    expect(callAt('=SUM(1,5; 2', 11, { decimal: ',' })).toEqual({ name: 'SUM', start: 1, argIndex: 1 });
    expect(callAt('=SUM(A1)', 8, en)).toBeNull();
    expect(callAt('SUM(A1', 6, en)).toBeNull();
  });

  it('spells out the repeating arguments as more are typed', () => {
    expect(signatureTokens('number1, [number2], …', 0)).toEqual({ tokens: ['number1', '[number2]', '…'], active: 0 });
    expect(signatureTokens('number1, [number2], …', 3)).toEqual({ tokens: ['number1', '[number2]', '[number3]', '[number4]', '…'], active: 3 });
    expect(signatureTokens('sum_range, criteria_range1, criteria1, [criteria_range2, criteria2], …', 5).tokens).toEqual([
      'sum_range',
      'criteria_range1',
      'criteria1',
      '[criteria_range2',
      'criteria2]',
      '[criteria_range3',
      'criteria3]',
      '…',
    ]);
    expect(signatureTokens('number, num_digits', 2)).toEqual({ tokens: ['number', 'num_digits'], active: -1 });
    expect(argumentCounts('lookup_value, table_array, col_index_num, [range_lookup]')).toEqual({ required: 3, total: 4, repeats: false });
  });
});

describe('a co-editor changes rows and columns under the user', () => {
  /** What the room client does: the op lands in the engine, then the controller hears of it. */
  const remote = (ctl: SheetController, op: Op) => {
    applyOp(ctl.engine, op);
    ctl.remoteOp(op);
  };
  const dims = (ctl: SheetController, type: 'insertDims' | 'deleteDims', axis: 'row' | 'col', at: number, count = 1, sheetId = ctl.activeSheetId): Op => ({
    type,
    sheetId,
    sheetName: ctl.engine.workbook.getSheet(sheetId)!.name,
    axis,
    at,
    count,
  });

  it('keeps an edit on its cell when a row is inserted above it', () => {
    const { ctl } = make();
    ctl.setInput(4, 1, 'old');
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, dims(ctl, 'insertDims', 'row', 4));
    expect(ctl.editing).toMatchObject({ row: 5, col: 1, text: 'mine' });
    expect(ctl.selection.active).toEqual({ row: 5, col: 1 });
    expect(ctl.commitEdit()).toBe(true);
    expect(value(ctl, 5, 1)).toBe('mine');
    expect(value(ctl, 4, 1)).toBeNull();
  });

  it('leaves an edit where it is for a row inserted below it', () => {
    const { ctl } = make();
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, dims(ctl, 'insertDims', 'row', 5));
    expect(ctl.editing).toMatchObject({ row: 4, col: 1 });
    expect(ctl.selection.active).toEqual({ row: 4, col: 1 });
  });

  it('drops the edit when the row it is in is deleted', () => {
    const { ctl } = make();
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, dims(ctl, 'deleteDims', 'row', 4));
    expect(ctl.editing).toBeNull();
    expect(ctl.selection.active).toEqual({ row: 4, col: 1 });
    expect(ctl.commitEdit()).toBe(true);
    expect(value(ctl, 4, 1)).toBeNull();
  });

  it('moves an edit up when a row above it is deleted', () => {
    const { ctl } = make();
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, dims(ctl, 'deleteDims', 'row', 1, 2));
    expect(ctl.editing).toMatchObject({ row: 2, col: 1 });
    ctl.commitEdit();
    expect(value(ctl, 2, 1)).toBe('mine');
  });

  it('shifts a selected range when a column is inserted left of it', () => {
    const { ctl } = make();
    ctl.select({ ranges: [{ r1: 1, c1: 2, r2: 3, c2: 4 }], active: { row: 1, col: 2 }, anchor: { row: 1, col: 2 } });
    remote(ctl, dims(ctl, 'insertDims', 'col', 0, 2));
    expect(ctl.selection.ranges).toEqual([{ r1: 1, c1: 4, r2: 3, c2: 6 }]);
    expect(ctl.selection.active).toEqual({ row: 1, col: 4 });
    expect(ctl.selection.anchor).toEqual({ row: 1, col: 4 });
  });

  it('shrinks a selected range over deleted rows and collapses it when all of them go', () => {
    const { ctl } = make();
    ctl.select({ ranges: [{ r1: 2, c1: 0, r2: 5, c2: 0 }], active: { row: 2, col: 0 }, anchor: { row: 2, col: 0 } });
    remote(ctl, dims(ctl, 'deleteDims', 'row', 4, 5));
    expect(ctl.selection.ranges).toEqual([{ r1: 2, c1: 0, r2: 3, c2: 0 }]);
    remote(ctl, dims(ctl, 'deleteDims', 'row', 0, 6));
    expect(ctl.selection.ranges).toEqual([{ r1: 2, c1: 0, r2: 2, c2: 0 }]);
  });

  it('does not shift this sheet for a change on another sheet', () => {
    const { ctl } = make();
    ctl.addSheet();
    const [first, other] = ctl.engine.workbook.sheets;
    ctl.setActiveSheet(first!.id);
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, dims(ctl, 'insertDims', 'row', 0, 3, other!.id));
    expect(ctl.editing).toMatchObject({ row: 4, col: 1 });
    expect(ctl.selection.active).toEqual({ row: 4, col: 1 });
  });

  it('follows a change inside a batch', () => {
    const { ctl } = make();
    ctl.select(cellSelection(4, 1));
    ctl.beginEdit({ text: 'mine' });
    remote(ctl, { type: 'batch', ops: [dims(ctl, 'insertDims', 'row', 0), dims(ctl, 'insertDims', 'col', 0)] });
    expect(ctl.editing).toMatchObject({ row: 5, col: 2 });
    expect(ctl.selection.active).toEqual({ row: 5, col: 2 });
  });
});

describe('Tab then Enter', () => {
  it('goes back to the column the Tab run started in', () => {
    const { ctl } = make();
    for (const text of ['a', 'b', 'c', 'd']) {
      ctl.beginEdit({ text });
      handleEditKey(ctl, key(text === 'd' ? 'Enter' : 'Tab'));
    }
    expect(ctl.selection.active).toEqual({ row: 1, col: 0 });
  });

  it('forgets the run once something else moves or selects', () => {
    const { ctl } = make();
    ctl.beginEdit({ text: 'a' });
    handleEditKey(ctl, key('Tab'));
    ctl.select(cellSelection(0, 2));
    ctl.advance(1, 0);
    expect(ctl.selection.active).toEqual({ row: 1, col: 2 });
    ctl.advance(0, 1);
    ctl.move(0, 1);
    ctl.advance(1, 0);
    expect(ctl.selection.active).toEqual({ row: 2, col: 4 });
  });
});

describe('freezing through a merged cell', () => {
  it('refuses a freeze line that would cut a merge, and says so', () => {
    const { ctl } = make();
    const notify = vi.fn();
    ctl.notify = notify;
    ctl.select({ ranges: [{ r1: 5, c1: 0, r2: 5, c2: 2 }], active: { row: 5, col: 0 }, anchor: { row: 5, col: 0 } });
    ctl.toggleMerge();
    ctl.setFreeze(0, 1);
    expect(ctl.sheet.freeze.cols).toBe(0);
    expect(notify).toHaveBeenCalledWith('freezeSplitsMerge');
    ctl.setFreeze(0, 3);
    expect(ctl.sheet.freeze.cols).toBe(3);
    ctl.setFreeze(2, 0);
    expect(ctl.sheet.freeze.rows).toBe(2);
  });
});

describe('values a merge throws away', () => {
  it('are told before merging, and there are none in an empty block or one that is merged', () => {
    const { ctl } = make();
    const range = { r1: 20, c1: 0, r2: 20, c2: 2 };
    ctl.select({ ranges: [range], active: { row: 20, col: 0 }, anchor: { row: 20, col: 0 } });
    expect(ctl.mergeLosesValues).toBe(false);
    ctl.setInput(20, 0, 'Kept');
    expect(ctl.mergeLosesValues).toBe(false);
    ctl.setInput(20, 2, 'Lost');
    expect(ctl.mergeLosesValues).toBe(true);
    ctl.toggleMerge();
    expect(value(ctl, 20, 0)).toBe('Kept');
    expect(value(ctl, 20, 2)).toBeNull();
    expect(ctl.mergeLosesValues).toBe(false);
  });
});

describe('merged cells and moving around them', () => {
  const merge = (ctl: SheetController, r: { r1: number; c1: number; r2: number; c2: number }) => {
    ctl.select({ ranges: [r], active: { row: r.r1, col: r.c1 }, anchor: { row: r.r1, col: r.c1 } });
    ctl.toggleMerge();
  };

  it('leaves a merged cell, just merged, on Enter and Tab instead of walking into it', () => {
    const { ctl } = make();
    merge(ctl, { r1: 0, c1: 0, r2: 1, c2: 2 });
    ctl.advance(1, 0);
    expect(ctl.selection.active).toEqual({ row: 2, col: 0 });
    merge(ctl, { r1: 4, c1: 0, r2: 4, c2: 2 });
    ctl.advance(0, 1);
    expect(ctl.selection.active).toEqual({ row: 4, col: 3 });
  });

  it('steps over the cells a merge hides when walking a selection', () => {
    const { ctl } = make();
    merge(ctl, { r1: 0, c1: 1, r2: 0, c2: 2 });
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 3 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.advance(0, 1);
    expect(ctl.selection.active).toEqual({ row: 0, col: 1 });
    ctl.advance(0, 1);
    expect(ctl.selection.active).toEqual({ row: 0, col: 3 });
  });

  it('refuses to move columns or rows through a merged cell, and says so', () => {
    const { ctl } = make();
    const notify = vi.fn();
    ctl.notify = notify;
    ctl.setInput(0, 4, 'E');
    merge(ctl, { r1: 2, c1: 1, r2: 2, c2: 2 });
    // Part of the merge (column B) moved away.
    ctl.moveDimsTo('col', 1, 1, 5);
    // Column E dropped between B and C.
    ctl.moveDimsTo('col', 4, 1, 2);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith('moveSplitsMerge');
    expect(value(ctl, 0, 4)).toBe('E');
    expect(ctl.sheet.merges).toEqual([{ r1: 2, c1: 1, r2: 2, c2: 2 }]);
    // The whole merge moves along, and moves around it are fine.
    ctl.moveDimsTo('col', 1, 2, 6);
    expect(ctl.sheet.merges).toEqual([{ r1: 2, c1: 4, r2: 2, c2: 5 }]);
    ctl.moveDimsTo('row', 0, 1, 5);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

describe('rows that fit wrapped text', () => {
  const tall = (ctl: SheetController) => (row: number) => (ctl.cellStyle(row, 0)?.wrap === 'wrap' ? 60 : null);

  it('grows a row when wrap is turned on, in one undo step, and leaves rows sized by hand', () => {
    const { ctl } = make();
    ctl.autoFit = tall(ctl);
    ctl.setInput(0, 0, 'long text');
    ctl.setInput(1, 0, 'other');
    ctl.resize('row', [1], 30);
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 1, c2: 0 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.format({ wrap: 'wrap' });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(60);
    expect(ctl.sheet.rows.sizeOf(1)).toBe(30);
    ctl.undo();
    expect(ctl.sheet.rows.sizeOf(0)).toBe(ctl.sheet.rows.defaultSize);
    expect(ctl.cellStyle(0, 0)?.wrap).toBeUndefined();
  });

  it('grows and shrinks a fitted row with the font size', () => {
    const { ctl } = make();
    ctl.autoFit = (row) => ((ctl.cellStyle(row, 0)?.fontSize ?? 10) > 14 ? 40 : null);
    ctl.setInput(0, 0, 'big');
    ctl.format({ fontSize: 24 });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(40);
    ctl.format({ fontSize: 10 });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(ctl.sheet.rows.defaultSize);
  });

  it('keeps fitting rows, in one undo step, once the undo history is full', () => {
    const { ctl } = make();
    ctl.autoFit = tall(ctl);
    // Past the 200-step undo limit, so the history's length no longer changes.
    for (let i = 0; i < 205; i++) ctl.setInput(5, 5, `edit ${i}`);
    ctl.setInput(0, 0, 'long text');
    ctl.select({ ranges: [{ r1: 0, c1: 0, r2: 0, c2: 0 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.format({ wrap: 'wrap' });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(60);
    ctl.undo();
    expect(ctl.sheet.rows.sizeOf(0)).toBe(ctl.sheet.rows.defaultSize);
    expect(ctl.cellStyle(0, 0)?.wrap).toBeUndefined();
    expect(ctl.engine.getValue(ctl.activeSheetId, 0, 0)).toBe('long text');
  });

  it('shrinks a fitted row back when wrap goes off, never below the default', () => {
    const { ctl } = make();
    ctl.autoFit = tall(ctl);
    ctl.setInput(0, 0, 'long text');
    ctl.format({ wrap: 'wrap' });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(60);
    ctl.format({ wrap: null });
    expect(ctl.sheet.rows.sizeOf(0)).toBe(ctl.sheet.rows.defaultSize);
  });
});

describe('closing parentheses on commit', () => {
  it('closes what is left open, ignoring parentheses in strings', () => {
    expect(closeOpenParens('=SUM(A1:A2')).toBe('=SUM(A1:A2)');
    expect(closeOpenParens('=IF(A1>0,SUM(B1:B2')).toBe('=IF(A1>0,SUM(B1:B2))');
    expect(closeOpenParens('=SUM(1)')).toBe('=SUM(1)');
    expect(closeOpenParens('="a(b"&(1')).toBe('="a(b"&(1)');
    expect(closeOpenParens('="(")')).toBe('="(")');
    expect(closeOpenParens('=1+(2')).toBe('=1+(2)');
    expect(closeOpenParens('(1')).toBe('(1');
  });

  it('commits an unclosed SUM as a working formula', () => {
    const { ctl } = make();
    ctl.setInput(0, 0, '1');
    ctl.setInput(1, 0, '2');
    ctl.setInput(2, 0, '=SUM(A1:A2');
    expect(ctl.engine.getValue(ctl.activeSheetId, 2, 0)).toBe(3);
    expect(ctl.inputText(2, 0)).toBe('=SUM(A1:A2)');
  });
});

describe('hiding the selected columns', () => {
  it('moves the selection to the next visible column, else the previous', () => {
    const { ctl } = make();
    ctl.select({ ranges: [wholeColumns(1, 1)], active: { row: 0, col: 1 }, anchor: { row: 0, col: 1 } });
    ctl.setHidden('col', true);
    expect(ctl.selection.active.col).toBe(2);
    expect(ctl.selection.ranges).toEqual([wholeColumns(2, 2)]);
    const last = ctl.sheet.colCount - 1;
    ctl.select({ ranges: [wholeColumns(last, last)], active: { row: 0, col: last }, anchor: { row: 0, col: last } });
    ctl.setHidden('col', true);
    expect(ctl.selection.active.col).toBe(last - 1);
  });

  it('does the same for rows', () => {
    const { ctl } = make();
    ctl.select({ ranges: [wholeRows(0, 1)], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
    ctl.setHidden('row', true);
    expect(ctl.selection.active.row).toBe(2);
  });
});

describe('the copy outline', () => {
  const copyIn = () => {
    const { ctl } = make();
    ctl.setInput(0, 0, 'a');
    ctl.select(cellSelection(0, 0));
    copySelection(ctl);
    return ctl;
  };

  it('is set by a copy and put down by Escape', () => {
    const ctl = copyIn();
    expect(ctl.copied?.range).toEqual({ r1: 0, c1: 0, r2: 0, c2: 0 });
    expect(handleGridKey(ctl, key('Escape'), 10)).toBe(true);
    expect(ctl.copied).toBeNull();
    expect(handleGridKey(ctl, key('Escape'), 10)).toBe(false);
  });

  it('stays after pasting a copy, goes after pasting a cut, an edit or another sheet', () => {
    const ctl = copyIn();
    ctl.select(cellSelection(2, 2));
    pasteInto(ctl, 'a', null);
    expect(ctl.copied).not.toBeNull();
    ctl.setInput(5, 5, 'x');
    expect(ctl.copied).toBeNull();

    ctl.select(cellSelection(0, 0));
    const payload = copySelection(ctl, true);
    ctl.select(cellSelection(3, 3));
    pasteInto(ctl, payload.text, payload.html);
    expect(ctl.copied).toBeNull();

    const other = copyIn();
    other.apply({ type: 'addSheet', sheetId: 'sheet-2', name: 'Two', index: 1 });
    other.copied = { sheetId: other.activeSheetId, range: { r1: 0, c1: 0, r2: 0, c2: 0 }, cut: false };
    other.setActiveSheet('sheet-2');
    expect(other.copied).toBeNull();
  });
});

