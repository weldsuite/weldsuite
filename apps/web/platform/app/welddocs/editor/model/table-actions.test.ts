import { describe, expect, it } from 'vitest';
import { BODY, MetricsMeasurer, PARA, caretAt, caretRect, cellOf, cellStoryAt } from '@weldsuite/docs-engine';
import { DocController } from './doc-controller';
import { insertTableAtCaret, formatCell, runTableAction, tableContext } from './table-actions';

function withTable() {
  const ctl = new DocController(null, { measurer: new MetricsMeasurer() });
  ctl.type('Above');
  ctl.enter();
  insertTableAtCaret(ctl, 2, 2);
  return ctl;
}

const cell = (ctl: DocController) => {
  const c = cellOf(ctl.doc, ctl.selection.story);
  return c ? [c.row, c.col] : null;
};

describe('tables in the editor', () => {
  it('puts the caret in the first cell of a new table', () => {
    const ctl = withTable();
    expect(cell(ctl)).toEqual([0, 0]);
    expect(tableContext(ctl)).toMatchObject({ rows: 2, cols: 2, headerRows: 0 });
  });

  it('moves through cells with Tab and adds a row after the last', () => {
    const ctl = withTable();
    ctl.type('a');
    ctl.tab(false);
    expect(cell(ctl)).toEqual([0, 1]);
    ctl.tab(false);
    ctl.tab(false);
    expect(cell(ctl)).toEqual([1, 1]);
    ctl.tab(true);
    expect(cell(ctl)).toEqual([1, 0]);
    ctl.tab(false);
    ctl.tab(false);
    expect(tableContext(ctl)?.rows).toBe(3);
    expect(cell(ctl)).toEqual([2, 0]);
    // Tab selects the next cell's text, as in Google Docs.
    ctl.setSelection(caretAt(ctl.selection.story, 0));
    ctl.tab(true);
    ctl.tab(true);
    ctl.tab(true);
    ctl.tab(true);
    expect(cell(ctl)).toEqual([0, 0]);
    expect(ctl.selection.anchor).toBe(0);
    expect(ctl.selection.head).toBe(1);
  });

  it('moves into and out of a table with Up and Down', () => {
    const ctl = withTable();
    ctl.setSelection(caretAt(BODY, 0));
    ctl.move(1, 'line', false);
    expect(cell(ctl)).toEqual([0, 0]);
    ctl.move(1, 'line', false);
    expect(cell(ctl)).toEqual([1, 0]);
    ctl.move(1, 'line', false);
    expect(ctl.selection.story).toBe(BODY);
    ctl.move(-1, 'line', false);
    expect(cell(ctl)).toEqual([1, 0]);
  });

  it('adds and deletes rows and columns, keeping the caret in the table', () => {
    const ctl = withTable();
    runTableAction(ctl, 'rowBelow');
    expect(cell(ctl)).toEqual([1, 0]);
    expect(tableContext(ctl)?.rows).toBe(3);
    runTableAction(ctl, 'colRight');
    expect(tableContext(ctl)?.cols).toBe(3);
    runTableAction(ctl, 'deleteRow');
    expect(tableContext(ctl)?.rows).toBe(2);
    runTableAction(ctl, 'deleteTable');
    expect(ctl.selection.story).toBe(BODY);
    expect(ctl.doc.tables.size).toBe(0);
    expect(ctl.doc.body.text()).toBe(`Above${PARA}${PARA}`);
  });
});

describe('merging from the editor', () => {
  it('merges down, then right from the merged cell, keeping both', () => {
    const ctl = withTable();
    runTableAction(ctl, 'mergeDown');
    expect(tableContext(ctl)?.block).toEqual({ top: 0, left: 0, bottom: 1, right: 0 });
    runTableAction(ctl, 'mergeRight');
    expect(tableContext(ctl)?.block).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
    // Nothing is left to the right or below to merge with.
    expect(tableContext(ctl)?.block.right).toBe(tableContext(ctl)!.cols - 1);
  });
});

describe('table of contents in the editor', () => {
  it('inserts, follows its links and updates', () => {
    const ctl = new DocController(null, { measurer: new MetricsMeasurer() });
    ctl.enter();
    ctl.type('Intro');
    ctl.setParagraphStyle('heading1');
    ctl.setSelection(caretAt(BODY, 0));
    ctl.insertToc('None');
    expect(ctl.hasToc).toBe(true);
    expect(ctl.doc.body.text()).toContain(`Intro\t\ufffc${PARA}`);
    const link = ctl.doc.textStyles.get(ctl.doc.body.styleAt(0))?.link ?? '';
    expect(ctl.goToAnchor(link.slice(1))).toBe(true);
    expect(ctl.doc.body.text(ctl.selection.head, ctl.selection.head + 5)).toBe('Intro');
    ctl.type('New ');
    ctl.updateTocs('None');
    expect(ctl.doc.body.text()).toContain(`New Intro\t\ufffc${PARA}`);
  });
});

describe('cells selected together', () => {
  /** A 2 by 2 table filled a, b, c, d. */
  function filled() {
    const ctl = withTable();
    for (const [i, letter] of ['a', 'b', 'c', 'd'].entries()) {
      if (i) ctl.tab(false);
      ctl.type(letter);
    }
    return ctl;
  }
  const table = (ctl: DocController) => cellOf(ctl.doc, ctl.selection.story)!.tableId;
  const story = (ctl: DocController, row: number, col: number) => cellStoryAt(ctl.doc, table(ctl), row, col)!;
  const texts = (ctl: DocController) => [[0, 0], [0, 1], [1, 0], [1, 1]].map(([r, c]) => ctl.doc.stories.get(story(ctl, r!, c!))!.text().replaceAll(PARA, ''));
  const at = (ctl: DocController, row: number, col: number) => {
    const r = caretRect(ctl.layout, story(ctl, row, col), 0)!;
    return [r.page, r.x + 1, r.y + 1] as const;
  };
  /** Presses in one cell and drags to another. */
  function drag(ctl: DocController, from: [number, number], to: [number, number]) {
    ctl.clickAt(...at(ctl, ...from));
    ctl.dragTo(...at(ctl, ...to));
  }

  it('selects from the cell a drag starts in to the one it is over', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [1, 1]);
    expect(ctl.selectedCells()?.rect).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
    expect(ctl.selectionRects()).toHaveLength(4);
    // Back in the first cell: text again.
    ctl.dragTo(...at(ctl, 0, 0));
    expect(ctl.selectedCells()).toBeNull();
    ctl.dragTo(...at(ctl, 0, 1));
    expect(ctl.selectionRects()).toHaveLength(2);
    ctl.setSelection(caretAt(BODY, 0));
    expect(ctl.selectedCells()).toBeNull();
  });

  it('selects to a cell that is clicked with Shift', () => {
    const ctl = filled();
    ctl.clickAt(...at(ctl, 0, 1));
    ctl.clickAt(...at(ctl, 1, 1), { extend: true });
    expect(ctl.selectedCells()?.rect).toEqual({ top: 0, left: 1, bottom: 1, right: 1 });
  });

  it('makes every selected cell bold, as one step, and keeps them selected', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [0, 1]);
    ctl.toggle('bold');
    const bold = (row: number, col: number) => !!ctl.doc.textStyles.get(ctl.doc.stories.get(story(ctl, row, col))!.styleAt(0)).bold;
    expect([bold(0, 0), bold(0, 1), bold(1, 0), bold(1, 1)]).toEqual([true, true, false, false]);
    expect(ctl.isActive('bold')).toBe(true);
    expect(ctl.selectedCells()).not.toBeNull();
    ctl.undo();
    expect([bold(0, 0), bold(0, 1)]).toEqual([false, false]);
  });

  it('copies the cells as a table, with their text for other apps', () => {
    const ctl = filled();
    drag(ctl, [0, 1], [1, 1]);
    const copied = ctl.copy()!;
    expect(copied.text.trim()).toBe('b\nd');
    expect(copied.html).toContain('<table');
    ctl.setSelection(caretAt(BODY, 0));
    ctl.paste(copied);
    const pasted = [...ctl.doc.tables.values()].find((t) => t.cols.length === 1);
    expect(pasted?.rows).toHaveLength(2);
  });

  it('counts the words, and makes a list, in the selected cells only', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [0, 1]);
    expect(ctl.stats(true).words).toBe(2);
    ctl.toggleList('bullet');
    ctl.indent(1);
    const list = (row: number, col: number) => {
      ctl.setSelection(caretAt(story(ctl, row, col), 0));
      return ctl.paragraph().list?.level;
    };
    expect([list(0, 0), list(0, 1), list(1, 0)]).toEqual([1, 1, undefined]);
  });

  it('clears the selected cells from the table menu', () => {
    const ctl = filled();
    drag(ctl, [0, 1], [1, 1]);
    runTableAction(ctl, 'clear');
    expect(texts(ctl)).toEqual(['a', '', 'c', '']);
  });

  it('keeps a table inside a copied cell, and selects from a cell to one with a table in it', () => {
    const ctl = filled();
    const outer = table(ctl);
    const inOuter = (row: number, col: number) => cellStoryAt(ctl.doc, outer, row, col)!;
    ctl.setSelection(caretAt(inOuter(1, 1), 0));
    insertTableAtCaret(ctl, 1, 1);
    ctl.type('inner');
    ctl.setSelection(caretAt(inOuter(0, 0), 0));
    const inner = [...ctl.doc.tables.keys()].find((id) => id !== outer)!;
    const r = caretRect(ctl.layout, cellStoryAt(ctl.doc, inner, 0, 0)!, 0)!;
    ctl.clickAt(r.page, r.x + 1, r.y + 1, { extend: true });
    expect(ctl.selectedCells()).toMatchObject({ table: outer, rect: { top: 0, left: 0, bottom: 1, right: 1 } });
    const copied = ctl.copy()!;
    ctl.setSelection(caretAt(BODY, 0));
    ctl.paste(copied);
    expect(ctl.doc.tables.size).toBe(4);
  });

  it('lets go of the cells when their table is gone', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [1, 1]);
    runTableAction(ctl, 'deleteTable');
    expect(ctl.selectedCells()).toBeNull();
  });

  it('undoes typing over the cells in one step', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [1, 1]);
    ctl.type('x');
    expect(texts(ctl)).toEqual(['x', '', '', '']);
    ctl.undo();
    expect(texts(ctl)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('empties the cells with Delete or by typing over them, and cuts', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [0, 1]);
    ctl.deleteForward();
    expect(texts(ctl)).toEqual(['', '', 'c', 'd']);
    drag(ctl, [1, 0], [1, 1]);
    ctl.type('x');
    expect(texts(ctl)).toEqual(['', '', 'x', '']);
    drag(ctl, [1, 1], [0, 0]);
    expect(ctl.cut()?.text).toContain('x');
    expect(texts(ctl)).toEqual(['', '', '', '']);
  });

  it('colours the cells, and leaves them alone when viewing', () => {
    const ctl = filled();
    drag(ctl, [0, 0], [1, 0]);
    formatCell(ctl, { background: '#ff0000' });
    expect(Object.values(ctl.doc.tables.get(table(ctl))!.cells ?? {}).filter((c) => c.background === '#ff0000')).toHaveLength(2);
    drag(ctl, [0, 0], [1, 1]);
    ctl.setEditMode('viewing');
    ctl.backspace();
    expect(texts(ctl)).toEqual(['a', 'b', 'c', 'd']);
  });
});
