import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { fillIn, installCanvas, newController, renderEditor } from './__tests__/harness';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(installCanvas);
beforeEach(() => vi.clearAllMocks());

function open(names = ['Costs', 'Income', 'Plan']) {
  const ctl = newController();
  ctl.renameSheet(ctl.activeSheetId, names[0]!);
  for (const name of names.slice(1)) {
    ctl.addSheet();
    ctl.renameSheet(ctl.activeSheetId, name);
  }
  ctl.openTab(ctl.engine.workbook.sheets[0]!.id);
  const g = renderEditor(ctl);
  const user = userEvent.setup();
  const tab = (name: string) => screen.getByRole('tab', { name });
  return {
    ...g,
    user,
    tab,
    names: () => screen.getAllByRole('tab').map((t) => t.textContent),
    menu: async (name: string) => {
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
      fireEvent.contextMenu(tab(name));
      return within(await screen.findByRole('menu'));
    },
  };
}

const field = () => screen.getByRole('tablist').querySelector('input')!;

describe('the sheet tabs', () => {
  it('open their sheet, with the mouse and the keyboard', async () => {
    const { user, tab, ctl } = open();
    await user.click(tab('Income'));
    expect(ctl.sheet.name).toBe('Income');
    fireEvent.keyDown(tab('Plan'), { key: 'Enter' });
    expect(ctl.sheet.name).toBe('Plan');
    expect(tab('Plan')).toHaveAttribute('aria-selected', 'true');
  });

  it('rename on a double click, and keep the name with Escape', async () => {
    const { user, tab, names } = open();
    await user.dblClick(tab('Costs'));
    await user.clear(field());
    await user.type(field(), 'Expenses{Enter}');
    expect(names()).toEqual(['Expenses', 'Income', 'Plan']);
    fireEvent.keyDown(tab('Income'), { key: 'F2' });
    await user.type(field(), 'x{Escape}');
    expect(names()).toEqual(['Expenses', 'Income', 'Plan']);
    await user.dblClick(tab('Income'));
    await user.clear(field());
    await user.type(field(), 'Plan{Enter}');
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/must be unique/));
  });

  it('have a menu: rename, duplicate, colour, move and delete', async () => {
    const { user, menu, names, ctl } = open();
    await user.click((await menu('Costs')).getByRole('menuitem', { name: 'Duplicate' }));
    expect(names()).toHaveLength(4);
    await user.click((await menu('Plan')).getByRole('menuitem', { name: 'Move left' }));
    expect(names().indexOf('Plan')).toBe(2);
    await user.click((await menu('Costs')).getByRole('menuitem', { name: 'Move right' }));
    expect(names().indexOf('Costs')).toBe(1);

    await user.click((await menu('Income')).getByRole('menuitem', { name: 'Rename' }));
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard('Sales{Enter}');
    expect(names()).toContain('Sales');

    const colours = async () => fireEvent.click((await menu('Sales')).getByRole('menuitem', { name: 'Change colour' }));
    await colours();
    const colour = (await screen.findAllByRole('button', { name: /^#/ }))[0]!;
    fireEvent.click(colour);
    const sales = ctl.engine.workbook.sheets.find((s) => s.name === 'Sales')!;
    expect(sales.props.tabColor).toBe(colour.getAttribute('aria-label'));
    await user.keyboard('{Escape}{Escape}');
    await colours();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }));
    expect(sales.props.tabColor).toBeFalsy();
    await user.keyboard('{Escape}{Escape}');

    await user.click((await menu('Sales')).getByRole('menuitem', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(names()).not.toContain('Sales');
  });

  it('go where they are dragged, with a line where they land', () => {
    const { tab, names } = open();
    const dataTransfer = { effectAllowed: '', setData: vi.fn(), getData: vi.fn() };
    fireEvent.dragStart(tab('Costs'), { dataTransfer });
    fireEvent.dragOver(tab('Plan'), { dataTransfer });
    expect(tab('Plan').querySelector('[aria-hidden]')?.className).toContain('-right-px');
    fireEvent.dragLeave(tab('Plan'), { dataTransfer });
    expect(tab('Plan').querySelector('[aria-hidden]')).toBeNull();
    fireEvent.dragOver(tab('Plan'), { dataTransfer });
    fireEvent.drop(tab('Plan'), { dataTransfer });
    fireEvent.dragEnd(tab('Costs'), { dataTransfer });
    expect(names()).toEqual(['Income', 'Plan', 'Costs']);
    fireEvent.dragStart(tab('Costs'), { dataTransfer });
    fireEvent.dragOver(tab('Income'), { dataTransfer });
    expect(tab('Income').querySelector('[aria-hidden]')?.className).toContain('-left-px');
    fireEvent.dragEnd(tab('Costs'), { dataTransfer });
    expect(names()).toEqual(['Income', 'Plan', 'Costs']);
  });

  it('only switch sheets without edit rights', async () => {
    const { user, tab, change, ctl } = open();
    change(() => ctl.setReadOnly(true));
    expect(screen.queryByRole('button', { name: 'Add sheet' })).not.toBeInTheDocument();
    await user.dblClick(tab('Income'));
    expect(ctl.sheet.name).toBe('Income');
    expect(field()).toBeNull();
  });

  it('say what the selected cells add up to', async () => {
    const ctl = newController();
    fillIn(ctl, [['Desk', '250'], ['Chair', '50']]);
    const { select, user } = { ...renderEditor(ctl), user: userEvent.setup() };
    select(0, 0, 1, 1);
    expect(screen.getByText('Sum: 300')).toBeInTheDocument();
    expect(screen.getByText('Average: 150')).toBeInTheDocument();
    expect(screen.getByText('Count: 4')).toBeInTheDocument();
    select(0, 0, 1, 0);
    expect(screen.queryByText(/^Sum/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add sheet' }));
    expect(screen.getAllByRole('tab')).toHaveLength(2);
  });
});
