import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { fillIn, installCanvas, newController, renderEditor } from './__tests__/harness';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(installCanvas);
beforeEach(() => vi.clearAllMocks());

const ROWS = [
  ['Item', 'Price'],
  ['Desk', '250'],
  ['Chair', '120.5'],
  ['Lamp', '35'],
];

function open() {
  const ctl = newController();
  fillIn(ctl, ROWS);
  const g = renderEditor(ctl);
  const user = userEvent.setup();
  const bar = within(screen.getByRole('toolbar'));
  const button = (name: string | RegExp) => bar.getByRole('button', { name });
  return {
    ...g,
    user,
    button,
    style: (row: number, col: number) => ctl.cellStyle(row, col) ?? {},
    sizeField: () => bar.getByRole('combobox', { name: 'Font size' }),
    /** Opens a row of icons in the toolbar and takes one. */
    pickIcon: async (menu: string, choice: string) => {
      await user.click(button(menu));
      await user.click(await screen.findByRole('menuitemradio', { name: choice }));
    },
    /** Opens a menu of the toolbar and takes a choice in it. */
    pick: async (menu: string, choice: string) => {
      await user.click(button(menu));
      const items = (await screen.findByRole('menu')).querySelectorAll('[role^="menuitem"]');
      await user.click([...items].find((item) => item.textContent?.startsWith(choice))!);
    },
  };
}

describe('the toolbar', () => {
  it('styles text and shows what the cell has', async () => {
    const { user, button, select, style } = open();
    select(1, 0);
    for (const name of ['Bold', 'Italic', 'Strikethrough', 'Underline']) await user.click(button(name));
    expect(style(1, 0)).toMatchObject({ bold: true, italic: true, strike: true, underline: true });
    expect(button('Bold')).toHaveAttribute('aria-pressed', 'true');
    await user.click(button('Clear formatting'));
    expect(style(1, 0).bold).toBeUndefined();
    await user.click(button('Undo'));
    expect(button('Bold')).toHaveAttribute('aria-pressed', 'true');
    await user.click(button('Redo'));
    expect(button('Bold')).toHaveAttribute('aria-pressed', 'false');
  });

  it('formats numbers', async () => {
    const { user, button, select, text, pick } = open();
    select(2, 1);
    await user.click(button('Format as currency'));
    expect(text(2, 1)).toContain('120.50');
    await user.click(button('Decrease decimal places'));
    expect(text(2, 1)).not.toContain('120.50');
    await user.click(button('Increase decimal places'));
    await user.click(button('Format as percent'));
    expect(text(2, 1)).toContain('%');
    expect(button('Format as percent')).toHaveAttribute('aria-pressed', 'true');
    await pick('More formats', 'Scientific');
    expect(text(2, 1)).toMatch(/E\+/);
  });

  it('aligns, wraps and sizes text, and says how a cell goes by its value', async () => {
    const { select, style, pick, pickIcon, sizeField, user, button } = open();
    select(1, 1);
    await user.click(button('Horizontal align'));
    expect(await screen.findByRole('menuitemradio', { name: 'Right' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'Center' }));
    await pickIcon('Vertical align', 'Middle');
    await pick('Text wrapping', 'Wrap');
    await user.click(sizeField());
    await user.click(screen.getByRole('option', { name: '14' }));
    // The keyboard goes back to the sheet.
    expect(document.activeElement).toHaveAttribute('data-sheet-editor');
    expect(style(1, 1)).toMatchObject({ hAlign: 'center', vAlign: 'middle', wrap: 'wrap', fontSize: 14 });
    await pickIcon('Horizontal align', 'Left');
    await pickIcon('Vertical align', 'Top');
    await pick('Text wrapping', 'Clip');
    expect(style(1, 1)).toMatchObject({ hAlign: 'left', vAlign: 'top', wrap: 'clip' });
    await pickIcon('Horizontal align', 'Right');
    await pickIcon('Vertical align', 'Bottom');
    await pick('Text wrapping', 'Overflow');
    expect(style(1, 1)).toMatchObject({ hAlign: 'right', vAlign: 'bottom' });
    expect(style(1, 1).wrap).toBeUndefined();
  });

  it('colours text and cells, and draws borders', async () => {
    const { user, button, select, style, pick } = open();
    select(1, 0);
    await user.click(button('Fill colour'));
    await user.click(await screen.findByRole('button', { name: '#ffff00' }));
    expect(style(1, 0).fill).toBe('#ffff00');
    await user.click(button('Text colour'));
    await user.click(await screen.findByRole('button', { name: '#ff0000' }));
    expect(style(1, 0).color).toBe('#ff0000');
    await user.click(button('Text colour'));
    await user.click(await screen.findByRole('button', { name: 'Reset' }));
    expect(style(1, 0).color).toBeUndefined();
    await pick('Borders', 'Outer borders');
    expect(style(1, 0).borderTop).toEqual({ style: 'thin' });
    await pick('Borders', 'Clear borders');
    expect(style(1, 0).borderTop).toBeUndefined();
  });

  it('asks before a merge loses values', async () => {
    const { user, button, select, ctl } = open();
    select(5, 0, 5, 1);
    await user.click(button('Merge cells'));
    expect(ctl.sheet.merges).toHaveLength(1);
    select(1, 0, 2, 1);
    await user.click(button('Merge cells'));
    const dialog = await screen.findByRole('alertdialog');
    expect(ctl.sheet.merges).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: /^Merge/ }));
    expect(ctl.sheet.merges).toHaveLength(2);
  });

  it('freezes rows and columns, up to the selected cell too', async () => {
    const { select, pick, ctl, user, button } = open();
    select(3, 3);
    await pick('Freeze', 'Up to row 4');
    await pick('Freeze', 'Up to column D');
    expect(ctl.sheet.freeze).toEqual({ rows: 4, cols: 4 });
    await user.click(button('Freeze'));
    expect(await screen.findByRole('menuitemradio', { name: 'Up to row 4' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: '1 row' }));
    await pick('Freeze', '2 columns');
    expect(ctl.sheet.freeze).toEqual({ rows: 1, cols: 2 });
    await pick('Freeze', 'No rows');
    await pick('Freeze', '1 column');
    await pick('Freeze', '2 rows');
    await pick('Freeze', 'No columns');
    expect(ctl.sheet.freeze).toEqual({ rows: 2, cols: 0 });
  });

  it('sorts by the selected column, and says when it cannot', async () => {
    const { select, pick, ctl, text } = open();
    select(1, 0);
    await pick('Sort', 'Sort A → Z');
    expect([1, 2, 3].map((r) => text(r, 0))).toEqual(['Chair', 'Desk', 'Lamp']);
    await pick('Sort', 'Sort Z → A');
    expect([1, 2, 3].map((r) => text(r, 0))).toEqual(['Lamp', 'Desk', 'Chair']);
    ctl.apply({ type: 'merge', sheetId: ctl.activeSheetId, ranges: [{ r1: 2, c1: 0, r2: 3, c2: 0 }] });
    await pick('Sort', 'Sort A → Z');
    expect(toast.error).toHaveBeenCalledWith("A range with merged cells can't be sorted.");
  });

  it('sorts a range by more than one column', async () => {
    const { select, pick, user, text } = open();
    select(1, 0);
    await pick('Sort', 'Sort range…');
    const dialog = await screen.findByRole('dialog');
    const q = within(dialog);
    expect(q.getByRole('checkbox', { name: 'Data has a header row' })).toBeChecked();
    await user.click(q.getByRole('button', { name: 'Add another sort column' }));
    await user.click(q.getByRole('button', { name: 'Remove' }));
    const [column, order] = q.getAllByRole('combobox');
    await user.click(column!);
    await user.click(await screen.findByRole('option', { name: 'Price' }));
    await user.click(order!);
    await user.click(await screen.findByRole('option', { name: 'Z → A' }));
    await user.click(order!);
    await user.click(await screen.findByRole('option', { name: 'A → Z' }));
    const range = q.getByRole('textbox');
    await user.clear(range);
    await user.click(q.getByRole('button', { name: 'Sort' }));
    expect(toast.error).toHaveBeenCalledWith('Enter a range on this sheet, such as A1:B10.');
    await user.type(range, 'A1:B4');
    await user.click(q.getByRole('button', { name: 'Sort' }));
    expect([1, 2, 3].map((r) => text(r, 0))).toEqual(['Lamp', 'Chair', 'Desk']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('writes a function over the cells above, opens the panels and adds a chart', async () => {
    const { select, pick, user, button, ctl } = open();
    select(4, 1);
    await pick('Functions', 'SUM');
    expect(ctl.editing?.text ?? ctl.inputText(4, 1)).toContain('SUM(');
    ctl.cancelEdit();
    await user.click(button('Conditional formatting'));
    expect(ctl.panel).toBe('formats');
    await user.click(button('Conditional formatting'));
    expect(ctl.panel).toBeNull();
    await user.click(button('Data validation'));
    expect(ctl.panel).toBe('validation');
    await user.click(button('Create a filter'));
    expect(ctl.sheet.filter).toBeTruthy();
    await user.click(button('Remove filter'));
    expect(ctl.sheet.filter).toBeFalsy();
    select(0, 0, 3, 1);
    await user.click(button(/chart/i));
    expect(ctl.sheet.charts).toHaveLength(1);
    await user.click(button(/pivot/i));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('puts what does not fit behind More', async () => {
    const wide = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 30, x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 30, toJSON: () => ({}) });
    try {
      const { user, button, select } = open();
      select(1, 0);
      expect(within(screen.getByRole('toolbar')).queryByRole('button', { name: 'Clear formatting' })).not.toBeInTheDocument();
      await user.click(button('More'));
      const more = within(await screen.findByRole('dialog'));
      expect(more.getByRole('button', { name: 'Clear formatting' })).toBeInTheDocument();
      await user.click(more.getByRole('button', { name: 'Clear formatting' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      wide.mockRestore();
    }
  });
});
