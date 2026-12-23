import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EN_LOCALE } from '@weldsuite/sheets-engine';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { toggleFilter } from '../model/rules';
import { cellSelection } from '../model/selection';
import { SheetController } from '../model/sheet-controller';
import { FilterMenu } from './cell-menus';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

/** The filter menu open on the suppliers of a small table. */
function openMenu() {
  const ctl = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
  ['Supplier', 'KPN', 'Bol', 'NS'].forEach((text, row) => ctl.setInput(row, 0, text));
  ctl.select(cellSelection(1, 0));
  toggleFilter(ctl);
  const onClose = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <FilterMenu controller={ctl} col={0} rect={{ x: 0, y: 0, w: 100, h: 24 }} onClose={onClose} />
    </I18nProvider>,
  );
  const suppliers = () => [1, 2, 3].map((row) => ctl.engine.getValue(ctl.activeSheetId, row, 0));
  const shown = () => [1, 2, 3].filter((row) => !ctl.sheet.rows.isCollapsed(row));
  return { suppliers, shown, onClose, search: screen.getByRole('searchbox'), user: userEvent.setup() };
}

const row = (name: RegExp) => screen.getByRole('option', { name });
const highlighted = () => screen.queryAllByRole('option', { selected: true }).map((o) => o.textContent);
const ticked = (name: RegExp) => row(name).querySelector('[role="checkbox"]')?.getAttribute('aria-checked');

describe('the condition of a filter menu', () => {
  it('is picked and typed with the keyboard without sorting the column', async () => {
    const { suppliers, onClose, user } = openMenu();
    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: 'Text contains' }));
    await user.type(screen.getByRole('textbox', { name: 'Value or formula' }), 'k{Enter}{ArrowDown}{Enter}');
    expect(suppliers()).toEqual(['KPN', 'Bol', 'NS']);
    expect(onClose).not.toHaveBeenCalled();
    expect(ticked(/KPN/)).toBe('true');
  });
});

describe('the search box of a filter menu', () => {
  it('keeps Enter from sorting the column', async () => {
    const { suppliers, onClose, search, user } = openMenu();
    await user.type(search, 'kpn{Enter}');
    expect(suppliers()).toEqual(['KPN', 'Bol', 'NS']);
    expect(onClose).not.toHaveBeenCalled();
    expect(highlighted()).toEqual([]);
    expect(ticked(/KPN/)).toBe('true');
  });

  it('keeps Enter from ticking the value the pointer is on', async () => {
    const { search, user } = openMenu();
    await user.click(search);
    await user.hover(row(/Bol/));
    await user.keyboard('{Enter}');
    expect(ticked(/Bol/)).toBe('true');
  });

  it('goes on to the values with the arrows, where Enter ticks one', async () => {
    const { suppliers, search, user } = openMenu();
    await user.type(search, 'kpn{ArrowDown}');
    expect(highlighted()).toEqual(['Select all']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(ticked(/KPN/)).toBe('false');
    expect(suppliers()).toEqual(['KPN', 'Bol', 'NS']);
    // Typing on is searching again: the row it was on is let go, also when the search hides it.
    await user.keyboard('x{Enter}');
    expect(highlighted()).toEqual([]);
    expect(suppliers()).toEqual(['KPN', 'Bol', 'NS']);
  });

  it('goes up to the sort order with the arrow, where Enter sorts', async () => {
    const { suppliers, onClose, search, user } = openMenu();
    await user.click(search);
    await user.keyboard('{ArrowUp}');
    expect(highlighted()).toEqual(['Sort Z → A']);
    await user.keyboard('{Enter}');
    expect(suppliers()).toEqual(['NS', 'KPN', 'Bol']);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('the values of a filter menu', () => {
  it('are ticked and unticked together, only those the search finds', async () => {
    const { shown, search, user } = openMenu();
    await user.type(search, 'zzz');
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();
    expect(screen.queryByRole('option', { name: 'Select all' })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'kpn');
    await user.click(row(/Select all/));
    expect(ticked(/KPN/)).toBe('false');
    await user.clear(search);
    expect([ticked(/Bol/), ticked(/NS/), ticked(/Select all/)]).toEqual(['true', 'true', 'mixed']);
    await user.click(row(/Select all/));
    expect([ticked(/KPN/), ticked(/Select all/)]).toEqual(['true', 'true']);
    await user.click(row(/Select all/));
    expect([ticked(/KPN/), ticked(/Bol/), ticked(/Select all/)]).toEqual(['false', 'false', 'false']);
    await user.click(row(/NS/));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(shown()).toEqual([3]);
  });

  it('leave the sheet as it is when cancelled', async () => {
    const { shown, onClose, user } = openMenu();
    await user.click(row(/KPN/));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(shown()).toEqual([1, 2, 3]);
  });
});
