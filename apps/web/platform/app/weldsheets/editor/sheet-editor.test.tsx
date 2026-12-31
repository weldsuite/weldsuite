import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Chart, Op } from '@weldsuite/sheets-engine';
import { drawn, drawnTexts, fillIn, GRID, installCanvas, newController, renderEditor, resizeGrid } from './__tests__/harness';
import { checkboxRect, dropdownRect, filterButtonRect } from './grid/renderer';
import { toggleFilter } from './model/rules';
import type { SheetController } from './model/sheet-controller';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(installCanvas);
beforeEach(() => {
  drawn.length = 0;
});

const EXPENSES = [
  ['Item', 'Price', 'Count'],
  ['Desk', '250', '2'],
  ['Chair', '120.5', '4'],
  ['Lamp', '35', '3'],
];

function expenses(setUp?: (ctl: SheetController) => void) {
  const ctl = newController();
  fillIn(ctl, EXPENSES);
  setUp?.(ctl);
  return renderEditor(ctl);
}

const center = (r: { x: number; y: number; w: number; h: number }): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
const strokes = () => drawn.filter((d) => d.method === 'strokeRect');

describe('selecting cells', () => {
  it('draws the cells and selects the one that is pressed, and those a drag goes over', () => {
    const g = expenses();
    expect(drawnTexts()).toEqual(expect.arrayContaining(['Chair', '120.5', 'A', '1']));
    g.click(g.middle(1, 1));
    expect(g.ctl.selection.active).toEqual({ row: 1, col: 1 });
    g.drag(g.middle(1, 0), g.middle(3, 2));
    expect(g.ctl.selection.ranges).toEqual([{ r1: 1, c1: 0, r2: 3, c2: 2 }]);
  });

  it('extends with Shift and adds with Ctrl', () => {
    const g = expenses();
    g.click(g.middle(1, 0));
    g.click(g.middle(2, 1), { shiftKey: true });
    expect(g.ctl.selection.ranges).toEqual([{ r1: 1, c1: 0, r2: 2, c2: 1 }]);
    g.drag(g.middle(3, 2), g.middle(4, 2), { ctrlKey: true });
    expect(g.ctl.selection.ranges).toEqual([
      { r1: 1, c1: 0, r2: 2, c2: 1 },
      { r1: 3, c1: 2, r2: 4, c2: 2 },
    ]);
  });

  it('takes a merged cell whole', () => {
    const g = expenses((ctl) => ctl.apply({ type: 'merge', sheetId: ctl.activeSheetId, ranges: [{ r1: 5, c1: 1, r2: 6, c2: 2 }] }));
    g.click(center(g.cell(6, 2)));
    expect(g.ctl.selection.active).toEqual({ row: 5, col: 1 });
    g.drag(g.middle(4, 0), g.middle(5, 1));
    expect(g.ctl.selection.ranges).toEqual([{ r1: 4, c1: 0, r2: 6, c2: 2 }]);
  });

  it('selects whole rows and columns from their headers, and everything from the corner', () => {
    const g = expenses();
    const col = (c: number): [number, number] => [center(g.cell(0, c))[0], 10];
    const row = (r: number): [number, number] => [10, center(g.cell(r, 0))[1]];
    g.drag(col(1), col(2));
    expect(g.ctl.selection.ranges[0]).toMatchObject({ c1: 1, c2: 2, r1: 0 });
    g.click(col(4), { shiftKey: true });
    expect(g.ctl.selection.ranges[0]).toMatchObject({ c1: 1, c2: 4 });
    g.drag(row(2), row(4));
    expect(g.ctl.selection.ranges[0]).toMatchObject({ r1: 2, r2: 4, c1: 0 });
    g.click([5, 5]);
    expect(g.ctl.selection.ranges[0]).toMatchObject({ r1: 0, c1: 0 });
    expect(g.ctl.selection.ranges[0]!.r2).toBeGreaterThan(1000);
  });

  it('shows what a press would do as the pointer moves', () => {
    const g = expenses();
    g.click(g.middle(1, 1));
    const cursorAt = (p: [number, number]) => {
      g.move(p);
      return g.grid().style.cursor;
    };
    const b2 = g.cell(1, 1);
    expect(cursorAt(g.middle(3, 0))).toBe('cell');
    expect(cursorAt([b2.x + b2.w - 1, b2.y + b2.h - 1])).toBe('crosshair');
    expect(cursorAt([b2.x + 20, b2.y])).toBe('grab');
    expect(cursorAt([b2.x + b2.w, 10])).toBe('col-resize');
    expect(cursorAt([10, b2.y + b2.h])).toBe('row-resize');
    expect(cursorAt([b2.x + 20, 10])).toBe('default');
    fireEvent.pointerLeave(g.grid());
  });
});

describe('dragging what is selected', () => {
  it('moves the cells by their outline, and copies them with Ctrl', () => {
    const g = expenses();
    g.click(g.middle(1, 0));
    const a2 = g.cell(1, 0);
    g.drag([a2.x + 20, a2.y], g.middle(5, 0));
    expect([g.text(1, 0), g.text(5, 0)]).toEqual(['', 'Desk']);
    const a6 = g.cell(5, 0);
    g.drag([a6.x + 20, a6.y], g.middle(7, 0), { ctrlKey: true });
    expect([g.text(5, 0), g.text(7, 0)]).toEqual(['Desk', 'Desk']);
  });

  it('selects the cell under a press on the outline that never moved', () => {
    const g = expenses();
    g.select(1, 0, 2, 1);
    const a3 = g.cell(2, 0);
    g.click([a3.x + 20, a3.y + a3.h - 1]);
    expect(g.ctl.selection.ranges).toEqual([{ r1: 2, c1: 0, r2: 2, c2: 0 }]);
  });

  it('fills a series from the handle, with what the last cell gets beside it', () => {
    const ctl = newController();
    fillIn(ctl, [['1'], ['2']]);
    const g = renderEditor(ctl);
    g.select(0, 0, 1, 0);
    const a2 = g.cell(1, 0);
    const handle: [number, number] = [a2.x + a2.w - 1, a2.y + a2.h - 1];
    g.press(handle);
    drawn.length = 0;
    g.move(g.middle(4, 0));
    expect(drawnTexts()).toContain('5');
    g.release(g.middle(4, 0));
    expect([2, 3, 4].map((r) => g.text(r, 0))).toEqual(['3', '4', '5']);
  });

  it('fills down as far as the data beside it on a double click on the handle', () => {
    const g = expenses();
    g.select(1, 3);
    g.change(() => void g.ctl.setInput(1, 3, '=B2*C2'));
    const d2 = g.cell(1, 3);
    g.doubleClick([d2.x + d2.w - 1, d2.y + d2.h - 1]);
    expect([1, 2, 3].map((r) => g.text(r, 3))).toEqual(['500', '482', '105']);
  });

  it('moves selected columns and rows by their headers', () => {
    const g = expenses();
    const col = (c: number, side = 0.5): [number, number] => [g.cell(0, c).x + g.cell(0, c).w * side, 10];
    g.click(col(0));
    g.move(col(0));
    expect(g.grid().style.cursor).toBe('grab');
    drawn.length = 0;
    g.press(col(0));
    g.move(col(2, 0.9));
    expect(drawn.some((d) => d.method === 'fillRect' && d.args[2] === 4 && d.args[3] === GRID.height)).toBe(true);
    g.release(col(2, 0.9));
    expect([0, 1, 2].map((c) => g.text(0, c))).toEqual(['Price', 'Count', 'Item']);

    const row = (r: number, side = 0.5): [number, number] => [10, g.cell(r, 0).y + g.cell(r, 0).h * side];
    g.click(row(3));
    g.drag(row(3), row(1, 0.2));
    expect([1, 2, 3].map((r) => g.text(r, 2))).toEqual(['Lamp', 'Desk', 'Chair']);
  });

  it('selects one column again after a press in a wider selection of columns', () => {
    const g = expenses();
    const col = (c: number): [number, number] => [center(g.cell(0, c))[0], 10];
    g.drag(col(0), col(2));
    g.click(col(1));
    expect(g.ctl.selection.ranges[0]).toMatchObject({ c1: 1, c2: 1 });
  });

  it('resizes a column and a row by their edges, and every selected one together', () => {
    const g = expenses();
    const edge = (c: number): [number, number] => [g.cell(0, c).x + g.cell(0, c).w, 10];
    const [x, y] = edge(1);
    g.drag([x, y], [x + 40, y]);
    expect(g.ctl.sheet.cols.sizeOf(1)).toBe(g.ctl.sheet.cols.defaultSize + 40);
    const row = g.cell(1, 0);
    g.drag([10, row.y + row.h], [10, row.y + row.h + 15]);
    expect(g.ctl.sheet.rows.sizeOf(1)).toBe(g.ctl.sheet.rows.defaultSize + 15);

    g.drag([center(g.cell(0, 0))[0], 10], [center(g.cell(0, 2))[0], 10]);
    const [bx, by] = edge(0);
    g.drag([bx, by], [bx + 30, by]);
    expect([0, 1, 2].map((c) => g.ctl.sheet.cols.sizeOf(c))).toEqual(Array(3).fill(g.ctl.sheet.cols.defaultSize + 30));
  });

  it('fits a column to its longest text on a double click on its edge', () => {
    const g = expenses((ctl) => void ctl.setInput(4, 0, 'A desk that goes up and down by itself'));
    const a1 = g.cell(0, 0);
    g.doubleClick([a1.x + a1.w, 10]);
    expect(g.ctl.sheet.cols.sizeOf(0)).toBeGreaterThan(37 * 7);
  });

  it('keeps scrolling while a drag is held past the edge', async () => {
    const g = expenses();
    let steps = 0;
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      if (steps++ < 3) queueMicrotask(() => run(0));
      return steps;
    });
    g.press(g.middle(3, 1));
    g.move([GRID.width + 60, GRID.height + 60]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    frame.mockRestore();
    expect(g.scroller().scrollTop).toBeGreaterThan(0);
    expect(g.scroller().scrollLeft).toBeGreaterThan(0);
    g.release([GRID.width + 60, GRID.height + 60]);
    expect(g.ctl.selection.ranges[0]!.r2).toBeGreaterThan(10);
  });
});

describe('typing in a cell', () => {
  it('starts with a key, keeps what is typed with Enter and goes down', () => {
    const g = expenses();
    g.select(4, 0);
    g.type('Rug');
    expect(g.editor()).toHaveValue('Rug');
    g.key('Enter');
    expect(g.text(4, 0)).toBe('Rug');
    expect(g.ctl.selection.active).toEqual({ row: 5, col: 0 });
  });

  it('opens a cell on a double click with its text, over the cells beside it when it is long', async () => {
    const g = expenses();
    g.doubleClick(g.middle(2, 0));
    expect(g.editor()).toHaveValue('Chair');
    const short = Number.parseInt(g.editor().style.width, 10);
    g.type('A chair with arms, wheels and a headrest that folds');
    expect(Number.parseInt(g.editor().style.width, 10)).toBeGreaterThan(short);
    g.key('Escape');
    expect(g.text(2, 0)).toBe('Chair');
  });

  it('keeps the side a right-aligned and a centred cell is on', () => {
    const g = expenses((ctl) => {
      ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: [{ r1: 4, c1: 1, r2: 4, c2: 1 }], patch: { hAlign: 'right' } });
      ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: [{ r1: 5, c1: 3, r2: 5, c2: 3 }], patch: { hAlign: 'center' } });
      ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: [{ r1: 6, c1: 0, r2: 6, c2: 0 }], patch: { wrap: 'wrap' } });
    });
    const long = 'a text that is wider than the cell it goes in, by far';
    const typeAt = (row: number, col: number) => {
      g.doubleClick(g.middle(row, col));
      g.type(long);
      const style = { ...g.editor().style, left: Number.parseInt(g.editor().style.left, 10), textAlign: g.editor().style.textAlign, rows: g.editor().rows };
      g.key('Escape');
      return style;
    };
    const right = typeAt(4, 1);
    expect(right.textAlign).toBe('right');
    expect(right.left).toBeLessThan(g.cell(4, 1).x);
    const centred = typeAt(5, 3);
    expect(centred.textAlign).toBe('center');
    expect(centred.left).toBeLessThan(g.cell(5, 3).x);
    expect(typeAt(6, 0).rows).toBeGreaterThan(1);
  });

  it('points at cells for a formula, outlined in the grid', async () => {
    const g = expenses();
    g.select(4, 1);
    g.type('=SUM(');
    g.editor().setSelectionRange(5, 5);
    drawn.length = 0;
    g.press(g.middle(1, 1));
    g.move(g.middle(3, 1));
    g.release(g.middle(3, 1));
    expect(g.editor()).toHaveValue('=SUM(B2:B4');
    expect(strokes().some((s) => s.stroke === '#1a73e8')).toBe(true);
    g.key('Enter');
    expect(g.text(4, 1)).toBe('405.5');
  });

  it('suggests functions and takes one with Tab', async () => {
    const g = expenses();
    g.select(4, 1);
    g.type('=aver');
    expect(within(await screen.findByRole('listbox')).getByText('AVERAGE')).toBeInTheDocument();
    g.key('Tab');
    expect(g.editor()).toHaveValue('=AVERAGE(');
  });

  it('copies, cuts and pastes', () => {
    const g = expenses();
    const clipboard = () => {
      const data: Record<string, string> = {};
      return { data, setData: (type: string, text: string) => void (data[type] = text), getData: (type: string) => data[type] ?? '' };
    };
    g.select(1, 0, 1, 1);
    const board = clipboard();
    fireEvent.copy(g.editor(), { clipboardData: board });
    expect(board.data['text/plain']).toBe('Desk\t250');
    g.select(5, 0);
    fireEvent.paste(g.editor(), { clipboardData: board });
    expect([g.text(5, 0), g.text(5, 1)]).toEqual(['Desk', '250']);

    g.select(3, 0);
    const cut = clipboard();
    fireEvent.cut(g.editor(), { clipboardData: cut });
    g.select(6, 0);
    g.key('v', { ctrlKey: true, shiftKey: true });
    fireEvent.paste(g.editor(), { clipboardData: cut });
    expect(g.text(6, 0)).toBe('Lamp');
  });

  it('moves with the keys and scrolls the cell into view', () => {
    const g = expenses();
    g.select(0, 0);
    g.key('ArrowDown');
    g.key('ArrowRight');
    expect(g.ctl.selection.active).toEqual({ row: 1, col: 1 });
    g.key('PageDown');
    expect(g.ctl.selection.active.row).toBeGreaterThan(10);
    g.select(200, 20);
    expect(g.scroller().scrollTop).toBeGreaterThan(0);
    expect(g.scroller().scrollLeft).toBeGreaterThan(0);
    fireEvent.scroll(g.scroller());
    expect(drawnTexts()).toContain('201');
  });
});

describe('rules in cells', () => {
  const RULES: Op[] = [
    {
      type: 'patchValidations',
      sheetId: '',
      set: [
        { id: 'v1', ranges: [{ r1: 1, c1: 3, r2: 3, c2: 3 }], criteria: { type: 'checkbox' }, strict: false },
        { id: 'v2', ranges: [{ r1: 1, c1: 4, r2: 3, c2: 4 }], criteria: { type: 'list', values: ['Office', 'Home'] }, strict: false, dropdown: true, help: 'Where it goes' },
        {
          id: 'v3',
          ranges: [{ r1: 1, c1: 2, r2: 3, c2: 2 }],
          criteria: { type: 'condition', condition: { op: 'numberLess', value: '4' } } as never,
          strict: false,
        },
      ],
    },
  ];
  const withRules = () =>
    expenses((ctl) => {
      for (const op of RULES) ctl.apply({ ...op, sheetId: ctl.activeSheetId } as Op);
    });

  it('ticks a checkbox with a click on it', () => {
    const g = withRules();
    const box = () => center(checkboxRect(g.cell(1, 3)));
    g.click(box());
    expect(g.ctl.engine.getValue(g.ctl.activeSheetId, 1, 3)).toBe(true);
    g.click(box());
    expect(g.ctl.engine.getValue(g.ctl.activeSheetId, 1, 3)).toBe(false);
  });

  it('opens a list from its arrow and puts the pick in the cell', async () => {
    const user = userEvent.setup();
    const g = withRules();
    g.press(center(dropdownRect(g.cell(1, 4))));
    await user.click(await screen.findByRole('option', { name: 'Home' }));
    expect(g.text(1, 4)).toBe('Home');
  });

  it('says what belongs in a cell with a wrong value, and what is wrong with the one under the pointer', () => {
    const g = withRules();
    g.change(() => void g.ctl.setInput(2, 4, 'Garden'));
    g.select(2, 4);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Where it goes');
    g.change(() => void g.ctl.setInput(5, 0, '=1/0'));
    g.move(g.middle(5, 0));
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('Where it goes');
  });

  it('opens the filter menu from a header, and marks a column that filters', async () => {
    const user = userEvent.setup();
    const g = expenses((ctl) => toggleFilter(ctl));
    g.press(center(filterButtonRect(g.cell(0, 0))));
    const menu = await screen.findByRole('searchbox');
    expect(menu).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Chair/ }));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(g.ctl.sheet.rows.sizeOf(2)).toBe(0);
    // Its row is hidden: the rows close up.
    drawn.length = 0;
    g.select(1, 0);
    expect(drawnTexts()).not.toContain('Chair');
  });
});

describe('a chart on the grid', () => {
  const CHART: Chart = {
    id: 'ch_1',
    type: 'column',
    title: 'Prices',
    categories: 'Sheet1!$A$2:$A$4',
    series: [{ values: 'Sheet1!$B$2:$B$4', name: 'Sheet1!$B$1' }] as never,
    anchor: { row: 5, col: 1, dx: 0, dy: 0 },
    width: 300,
    height: 180,
  };
  const withChart = () =>
    expenses((ctl) => {
      const name = ctl.sheet.name;
      const fix = (s?: string) => s?.replace('Sheet1', name.includes(' ') ? `'${name}'` : name);
      ctl.apply({
        type: 'patchCharts',
        sheetId: ctl.activeSheetId,
        set: [{ ...CHART, categories: fix(CHART.categories), series: CHART.series.map((s) => ({ ...s, values: fix((s as { values: string }).values)!, name: fix((s as { name?: string }).name) })) as never }],
      });
    });

  it('is picked with a press, moved by a drag and put down with Escape', () => {
    const g = withChart();
    const at = g.cell(5, 1);
    const inside: [number, number] = [at.x + 100, at.y + 60];
    g.drag(inside, [inside[0] + 100, inside[1] + 21]);
    expect(g.ctl.selectedChart).toBe('ch_1');
    expect(g.ctl.sheet.charts[0]!.anchor).toMatchObject({ row: 6, col: 2 });
    g.type('x');
    expect(g.ctl.editing).toBeNull();
    g.key('Escape');
    expect(g.ctl.selectedChart).toBeNull();
  });

  it('is resized by a handle of the picked one', () => {
    const g = withChart();
    const at = g.cell(5, 1);
    g.click([at.x + 100, at.y + 60]);
    const corner: [number, number] = [at.x + 300, at.y + 180];
    g.move(corner);
    expect(g.grid().style.cursor).toBe('nwse-resize');
    g.drag(corner, [corner[0] + 50, corner[1] + 40]);
    expect(g.ctl.sheet.charts[0]).toMatchObject({ width: 350, height: 220 });
  });

  it('opens its editor with Enter or a double click, and goes with Delete', () => {
    const g = withChart();
    const at = g.cell(5, 1);
    const inside: [number, number] = [at.x + 100, at.y + 60];
    g.doubleClick(inside);
    expect(g.ctl.panel).toBe('chart');
    g.change(() => g.ctl.openPanel(null));
    g.rightClick(inside);
    g.key('Enter');
    expect(g.ctl.panel).toBe('chart');
    g.key('Delete');
    expect(g.ctl.sheet.charts).toEqual([]);
  });

  it('scrolls into view when it is picked below the fold', () => {
    const g = withChart();
    g.change(() => g.ctl.apply({ type: 'patchCharts', sheetId: g.ctl.activeSheetId, set: [{ ...g.ctl.sheet.charts[0]!, anchor: { row: 60, col: 12, dx: 0, dy: 0 } }] }));
    g.change(() => g.ctl.selectChart('ch_1'));
    expect(g.scroller().scrollTop).toBeGreaterThan(0);
    expect(g.scroller().scrollLeft).toBeGreaterThan(0);
  });
});

describe('what is drawn', () => {
  it('runs text over the empty cells beside it, over their lines', () => {
    const ctl = newController();
    ctl.setInput(2, 0, 'A title that runs over the cells to its right');
    ctl.setInput(3, 4, 'Right-aligned text that is long');
    ctl.setInput(4, 4, 'Centred text that is long enough');
    ctl.setInput(6, 0, '=1/3');
    ctl.setInput(7, 0, '123456789012345');
    const at = (row: number, col: number) => [{ r1: row, c1: col, r2: row, c2: col }];
    ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: at(3, 4), patch: { hAlign: 'right', fill: '#ffeeaa' } });
    ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: at(4, 4), patch: { hAlign: 'center', underline: true, strike: true } });
    ctl.apply({ type: 'resizeDims', sheetId: ctl.activeSheetId, axis: 'col', entries: [[0, 60]] });
    const g = renderEditor(ctl);
    expect(drawnTexts()).toContain('A title that runs over the cells to its right');
    // A number that does not fit loses decimals, or shows as ###.
    expect(drawnTexts().some((t) => /^0\.3+$/.test(String(t)))).toBe(true);
    expect(drawnTexts().some((t) => /^#+$|E\+/.test(String(t)))).toBe(true);
    // The line between two cells the title runs over is painted away.
    const b3 = g.cell(2, 1);
    expect(drawn.some((d) => d.method === 'fillRect' && d.args[0] === b3.x - 1 && d.args[1] === b3.y && d.args[2] === 1)).toBe(true);
  });

  it('breaks wrapped text into lines, also inside a long word', () => {
    const ctl = newController();
    ctl.setInput(0, 0, 'a few words and https://example.com/a/very/long/link');
    ctl.apply({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: [{ r1: 0, c1: 0, r2: 0, c2: 0 }], patch: { wrap: 'wrap' } });
    renderEditor(ctl);
    const lines = drawnTexts().map(String);
    expect(lines).toContain('a few words');
    expect(lines.some((l) => l.startsWith('/') || l.endsWith('/') || l.includes('example'))).toBe(true);
    expect(lines).not.toContain('https://example.com/a/very/long/link');
  });

  it('draws borders only around a merged cell, and none of its own lines inside', () => {
    const g = expenses((ctl) => {
      ctl.apply({ type: 'merge', sheetId: ctl.activeSheetId, ranges: [{ r1: 5, c1: 0, r2: 6, c2: 1 }] });
      ctl.select({ ranges: [{ r1: 5, c1: 0, r2: 6, c2: 1 }], active: { row: 5, col: 0 }, anchor: { row: 5, col: 0 } });
      ctl.setBorders('all', { style: 'dashed', color: '#ff0000' });
      ctl.format({ fill: '#ddeeff' });
    });
    const red = drawn.filter((d) => d.method === 'lineTo' && d.stroke === '#ff0000').map((d) => d.args as [number, number]);
    const box = g.rect({ r1: 5, c1: 0, r2: 6, c2: 1 });
    const middle = Math.round(g.cell(5, 1).x) - 0.5;
    expect(red.length).toBeGreaterThan(0);
    // No upright line where the two columns meet: those that end there end on the outline.
    expect(red.filter(([x, y]) => x === middle && y > box.y && y < box.y + box.h - 1)).toEqual([]);
  });

  it('draws a connected table with a header row, bands and its name', async () => {
    const user = userEvent.setup();
    const ctl = newController();
    fillIn(ctl, EXPENSES);
    ctl.setInput(3, 3, 'over the band');
    ctl.apply({ type: 'patchDataTables', sheetId: ctl.activeSheetId, set: [{ id: 'dt_1', range: { r1: 0, c1: 0, r2: 3, c2: 2 } }] });
    const g = renderEditor(ctl, { tableLabels: { dt_1: 'Companies' } });
    g.select(2, 1);
    await user.click(screen.getByRole('button', { name: /Companies/ }));
    expect(g.ctl.selection.ranges[0]).toEqual({ r1: 0, c1: 0, r2: 3, c2: 2 });
    expect((await screen.findAllByRole('menuitem')).length).toBeGreaterThan(1);
    await user.keyboard('{Escape}');
    g.change(() => g.ctl.setReadOnly(true));
    await user.click(screen.getByRole('button', { name: /Companies/ }));
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('marks hidden rows and columns, and shows them again with a click on the mark', () => {
    const g = expenses((ctl) => {
      ctl.apply({ type: 'hideDims', sheetId: ctl.activeSheetId, axis: 'col', indices: [1], hidden: true });
      ctl.apply({ type: 'hideDims', sheetId: ctl.activeSheetId, axis: 'row', indices: [2], hidden: true });
    });
    const c = g.cell(0, 2);
    g.move([c.x, 10]);
    expect(g.grid().title).toMatch(/unhide columns/i);
    g.click([c.x, 10]);
    expect(g.ctl.sheet.cols.isHidden(1)).toBe(false);
    const r = g.cell(3, 0);
    g.move([10, r.y]);
    expect(g.grid().title).toMatch(/unhide rows/i);
    g.click([10, r.y]);
    expect(g.ctl.sheet.rows.isHidden(2)).toBe(false);
  });

  it('keeps frozen rows and columns in place, with a line beside them', () => {
    const g = expenses((ctl) => ctl.setFreeze(1, 1));
    g.select(100, 15);
    fireEvent.scroll(g.scroller());
    drawn.length = 0;
    g.select(101, 15);
    expect(drawnTexts()).toEqual(expect.arrayContaining(['Item', '1', 'A']));
    expect(drawn.some((d) => d.method === 'fillRect' && d.args[2] === 3 && d.args[0] !== 0)).toBe(true);
  });

  it('shows where the others are, with their name for a moment and under the pointer', () => {
    vi.useFakeTimers();
    try {
      const g = expenses();
      const peer = { clientId: 'c1', userId: 'user_2', name: 'Grace', color: '#e8710a', presence: { sheetId: g.ctl.activeSheetId, active: { row: 4, col: 1 }, ranges: [{ r1: 4, c1: 1, r2: 5, c2: 2 }] } };
      g.change(() => g.ctl.setPeers([peer] as never));
      expect(drawnTexts()).toContain('Grace');
      g.change(() => void vi.advanceTimersByTime(4000));
      drawn.length = 0;
      g.select(8, 0);
      expect(drawnTexts()).not.toContain('Grace');
      expect(strokes().some((s) => s.stroke === '#e8710a')).toBe(true);
      g.move(g.middle(4, 1));
      expect(drawnTexts()).toContain('Grace');
      g.change(() => g.ctl.setPeers([]));
      g.move(g.middle(3, 1));
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the agent on the cells it points at for a moment, and under the pointer', () => {
    vi.useFakeTimers();
    try {
      const g = expenses();
      const outlines = () => strokes().length;
      g.change(() => g.ctl.pointAt({ sheetId: g.ctl.activeSheetId, ranges: [{ r1: 4, c1: 1, r2: 5, c2: 2 }], name: 'Costs' }));
      expect(drawnTexts()).toContain('Costs');
      g.change(() => void vi.advanceTimersByTime(4000));
      drawn.length = 0;
      g.select(8, 0);
      expect(drawnTexts()).not.toContain('Costs');
      expect(outlines()).toBeGreaterThan(0);
      g.move(g.middle(5, 2));
      expect(drawnTexts()).toContain('Costs');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the dark theme', () => {
  it('lightens dark text, and keeps it dark on a light fill', () => {
    document.documentElement.classList.add('dark');
    try {
      const at = (row: number) => [{ r1: row, c1: 0, r2: row, c2: 0 }];
      expenses((ctl) => {
        const sheetId = ctl.activeSheetId;
        ctl.apply({ type: 'formatRanges', sheetId, ranges: at(1), patch: { color: '#331100' } });
        ctl.apply({ type: 'formatRanges', sheetId, ranges: at(2), patch: { fill: '#ffff00' } });
        ctl.apply({ type: 'formatRanges', sheetId, ranges: at(3), patch: { color: '#000000' } });
      });
      const colorOf = (text: string) => String(drawn.find((d) => d.method === 'fillText' && d.args[0] === text)?.fill);
      expect(colorOf('Desk')).not.toBe('#331100');
      expect(colorOf('Chair')).toBe('#202124');
      expect(colorOf('Lamp')).toBe(colorOf('Item'));
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });
});

describe('around the grid', () => {
  it('goes back to where it was once a side panel that narrowed it closes', () => {
    const g = expenses();
    g.select(2, 7);
    const before = g.scroller().scrollLeft;
    resizeGrid(500);
    fireEvent.scroll(g.scroller());
    expect(g.scroller().scrollLeft).toBeGreaterThan(before);
    resizeGrid(900);
    expect(g.scroller().scrollLeft).toBe(before);
  });

  it('never scrolls the canvas off its row numbers', () => {
    const css = document.head.appendChild(document.createElement('style'));
    css.textContent = '[data-sheet-grid] { overflow-x: hidden; overflow-y: hidden; }';
    const g = expenses();
    const frame = g.grid().closest<HTMLElement>('[data-sheet-grid]')!;
    frame.scrollLeft = 12;
    frame.scrollTop = 8;
    fireEvent.scroll(frame);
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([0, 0]);
    css.remove();
  });

  it('adds rows at the bottom', async () => {
    const user = userEvent.setup();
    const g = expenses();
    const before = g.ctl.sheet.rowCount;
    g.select(before - 1, 0);
    g.scrollTo(0, g.ctl.sheet.rows.offsetOf(before) - GRID.height / 2);
    const count = await screen.findByRole('spinbutton');
    await user.clear(count);
    await user.type(count, '5{Enter}');
    expect(g.ctl.sheet.rowCount).toBe(before + 5);
  });

  it('opens the menu of what was right-clicked', async () => {
    const g = expenses();
    g.rightClick(g.middle(2, 1));
    expect(g.ctl.selection.active).toEqual({ row: 2, col: 1 });
    expect(await screen.findByRole('menu')).toBeInTheDocument();
  });

  it('scrolls on a wheel turn over the headers', () => {
    const g = expenses();
    fireEvent.wheel(g.grid(), { deltaX: 30, deltaY: 40 });
    expect([g.scroller().scrollLeft, g.scroller().scrollTop]).toEqual([30, 40]);
  });

  it('leaves everything as it is on a read-only sheet', () => {
    const g = expenses((ctl) => ctl.setReadOnly(true));
    g.select(1, 0);
    const a2 = g.cell(1, 0);
    g.drag([a2.x + 20, a2.y], g.middle(5, 0));
    g.type('Rug');
    expect([g.text(1, 0), g.text(5, 0)]).toEqual(['Desk', '']);
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
  });
});
