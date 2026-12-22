import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { fillIn, installCanvas, newController, renderEditor } from '../__tests__/harness';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(installCanvas);
beforeEach(() => vi.clearAllMocks());

function open(panel: 'formats' | 'validation') {
  const ctl = newController();
  fillIn(ctl, [['Price'], ['250'], ['120'], ['35']]);
  const g = renderEditor(ctl);
  g.select(1, 0, 3, 0);
  act(() => ctl.openPanel(panel));
  const user = userEvent.setup();
  /** The panel as it is now: its list and its editor are two panels. */
  const side = () => within(screen.getByRole('complementary'));
  return {
    ...g,
    user,
    side,
    press: (name: string) => user.click(side().getByRole('button', { name })),
    /** Picks an option of the `at`th dropdown of the panel. */
    choose: async (at: number, name: string) => {
      await user.click(side().getAllByRole('combobox')[at]!);
      await user.click(await screen.findByRole('option', { name }));
    },
  };
}

describe('the conditional formatting panel', () => {
  it('makes a rule, shows it on the grid while it is made, and changes it', async () => {
    const { ctl, user, side, press, choose } = open('formats');
    expect(side().getByText('No rules yet.')).toBeInTheDocument();
    await press('Add rule');
    expect(side().getByRole('textbox', { name: 'Apply to range' })).toHaveValue('A2:A4');
    await choose(0, 'Greater than');
    await press('Done');
    expect(toast.error).toHaveBeenCalledTimes(1);
    await user.type(side().getAllByRole('textbox')[1]!, '100');
    for (const name of ['Bold', 'Italic', 'Underline', 'Strikethrough']) await press(name);
    await press('Text colour');
    await user.click(await screen.findByRole('button', { name: '#980000' }));
    await press('Fill colour');
    await user.click(await screen.findByRole('button', { name: 'None' }));
    expect(ctl.conditionalStyle(1, 0)).toMatchObject({ bold: true, color: '#980000' });
    expect(ctl.conditionalStyle(3, 0)).toBeUndefined();
    await press('Done');
    expect(ctl.sheet.conditionalFormats).toHaveLength(1);
    expect(side().getByText('Greater than 100')).toBeInTheDocument();

    await user.click(side().getByText('Greater than 100'));
    const range = side().getByRole('textbox', { name: 'Apply to range' });
    await user.clear(range);
    await user.type(range, 'nowhere');
    await press('Done');
    expect(toast.error).toHaveBeenLastCalledWith('Enter a range on this sheet, such as A1:B10.');
    await press('Remove rule');
    expect(ctl.sheet.conditionalFormats).toEqual([]);
  });

  it('makes a colour scale, and orders and removes rules', async () => {
    const { ctl, user, side, press, choose } = open('formats');
    await press('Add rule');
    await press('Cancel');
    await press('Add rule');
    await press('Done');
    await press('Add rule');
    await user.click(side().getByRole('tab', { name: 'Colour scale' }));
    await choose(1, 'Number');
    const middle = side().getByRole('textbox', { name: 'Number' });
    await user.clear(middle);
    await user.type(middle, '100');
    await press('Midpoint colour');
    await user.click(await screen.findByRole('button', { name: '#ffff00' }));
    await press('Done');
    const kinds = () => ctl.sheet.conditionalFormats.map((r) => r.rule.type);
    expect(ctl.sheet.conditionalFormats[1]!.rule).toMatchObject({ type: 'colorScale', points: [{ kind: 'min' }, { kind: 'number', value: 100, color: '#ffff00' }, { kind: 'max' }] });
    await user.click(side().getAllByRole('button', { name: 'Move up' })[1]!);
    expect(kinds()).toEqual(['colorScale', 'condition']);
    await user.click(side().getAllByRole('button', { name: 'Move down' })[0]!);
    expect(kinds()).toEqual(['condition', 'colorScale']);
    await user.click(side().getAllByRole('button', { name: 'Remove rule' })[0]!);
    expect(kinds()).toEqual(['colorScale']);
    await user.click(side().getByText('Colour scale'));
    expect(side().getByRole('tab', { name: 'Colour scale' })).toHaveAttribute('aria-selected', 'true');
    await press('Close');
    expect(ctl.panel).toBeNull();
  });

  it('keeps an open rule with its sheet while another one shows', async () => {
    const { ctl, side, press, change } = open('formats');
    const first = ctl.activeSheetId;
    await press('Add rule');
    change(() => ctl.addSheet());
    expect(side().getByRole('status')).toHaveTextContent(/^This rule is for /);
    await press('Done');
    expect(ctl.activeSheetId).toBe(first);
    expect(ctl.sheet.conditionalFormats).toHaveLength(1);
  });
});

describe('the data validation panel', () => {
  it('makes a dropdown, and says what is missing', async () => {
    const { ctl, user, side, press } = open('validation');
    await press('Add rule');
    await press('Done');
    expect(toast.error).toHaveBeenLastCalledWith('Enter at least one item.');
    await user.type(side().getByRole('textbox', { name: 'Items, one per line' }), 'Office{Enter}Home');
    await user.click(side().getByRole('checkbox', { name: 'Show a dropdown arrow in the cell' }));
    await user.click(side().getByRole('radio', { name: 'Reject the input' }));
    await press('Done');
    expect(ctl.sheet.validations[0]).toMatchObject({ criteria: { type: 'list', values: ['Office', 'Home'] }, strict: true, dropdown: false });
    expect(side().getByText('Dropdown: Office, Home')).toBeInTheDocument();
    await press('Remove rule');
    expect(ctl.sheet.validations).toEqual([]);
  });

  it('takes the items from a range, a checkbox or a condition', async () => {
    const { ctl, user, side, press, choose } = open('validation');
    await press('Add rule');
    await choose(0, 'Dropdown (from a range)');
    await press('Done');
    expect(toast.error).toHaveBeenLastCalledWith('Enter the range the items come from.');
    await user.type(side().getByRole('textbox', { name: /^Range, for example/ }), '=A1:A4');
    await press('Done');
    expect(side().getByText('Dropdown (from a range): A1:A4')).toBeInTheDocument();

    await user.click(side().getByText('Dropdown (from a range): A1:A4'));
    await choose(0, 'Condition');
    await choose(1, 'Is between');
    await press('Done');
    expect(toast.error).toHaveBeenLastCalledWith(expect.any(String));
    await user.type(side().getByPlaceholderText('From'), '10');
    await user.type(side().getByPlaceholderText('To'), '200');
    await press('Done');
    expect(side().getByText('Is between 10 – 200')).toBeInTheDocument();
    expect(ctl.isInvalid(1, 0)).toBe(true);
    expect(ctl.isInvalid(2, 0)).toBe(false);

    await user.click(side().getByText('Is between 10 – 200'));
    await choose(1, 'Custom formula is');
    await user.clear(side().getByPlaceholderText('=B2>100'));
    await user.type(side().getByPlaceholderText('=B2>100'), '=A2>100');
    await press('Done');
    expect(side().getByText(/^Custom formula is =A2>100/)).toBeInTheDocument();
    await user.click(side().getByText(/^Custom formula is/));
    await choose(0, 'Checkbox');
    await press('Done');
    expect(side().getByText('Checkbox')).toBeInTheDocument();
    await user.click(side().getByText('Checkbox'));
    await press('Remove rule');
    expect(side().getByText('No rules yet.')).toBeInTheDocument();
    await press('Close');
    expect(ctl.panel).toBeNull();
  });
});
