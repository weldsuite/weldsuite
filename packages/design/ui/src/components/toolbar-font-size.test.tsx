import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@weldsuite/ui/components/tooltip';
import { stepFontSize, ToolbarFontSize, type ToolbarFontSizeProps } from './toolbar-font-size';

afterEach(cleanup);
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => undefined;

function setup(props: Partial<ToolbarFontSizeProps> = {}) {
  const onChange = vi.fn();
  const onDone = vi.fn();
  render(
    <TooltipProvider>
      <ToolbarFontSize value={14} onChange={onChange} onDone={onDone} labels={{ size: 'Font size', decrease: 'Smaller', increase: 'Larger' }} {...props} />
      <button type="button">Elsewhere</button>
    </TooltipProvider>,
  );
  return { field: screen.getByRole<HTMLInputElement>('combobox', { name: 'Font size' }), onChange, onDone, user: userEvent.setup() };
}

describe('ToolbarFontSize', () => {
  it('selects the number and lists the sizes on a click, the one in use checked', async () => {
    const { field, user } = setup();
    await user.click(field);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 2]);
    const list = screen.getByRole('listbox', { name: 'Font size' });
    expect(within(list).getAllByRole('option')).toHaveLength(14);
    expect(within(list).getByRole('option', { selected: true }).textContent).toBe('14');
  });

  it('applies a picked size once and hands typing back', async () => {
    const { field, onChange, onDone, user } = setup();
    await user.click(field);
    await user.click(screen.getByRole('option', { name: '24' }));
    expect(onChange.mock.calls).toEqual([[24]]);
    expect(onDone).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(field);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('takes a typed size, with a point or a comma, on Enter or on leaving', async () => {
    const { field, onChange, user } = setup();
    await user.click(field);
    await user.keyboard('10,5{Enter}');
    expect(onChange.mock.calls).toEqual([[10.5]]);
    await user.click(field);
    await user.keyboard('33');
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(onChange).toHaveBeenLastCalledWith(33);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('leaves the size alone on Escape, on nonsense and on just a look', async () => {
    const { field, onChange, user } = setup({ value: 11.25 });
    await user.click(field);
    await user.keyboard('60{Escape}');
    await user.click(field);
    await user.keyboard('big{Enter}');
    await user.click(field);
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(field.value).toBe('11.3');
  });

  it('walks the list with the arrow keys from the size in use', async () => {
    const { field, onChange, user } = setup();
    await user.click(field);
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(field.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: '18' }).id);
    await user.keyboard('{Enter}');
    expect(onChange.mock.calls).toEqual([[18]]);
  });

  it('starts from the nearest size when the one in use is not in the list', async () => {
    const { field, onChange, user } = setup({ value: 13 });
    await user.click(field);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange.mock.calls).toEqual([[14]]);
  });

  it('offers a choice that is not a number before the sizes', async () => {
    const onSelect = vi.fn();
    const { field, onChange, user } = setup({ auto: { label: 'Auto', active: true, onSelect } });
    expect(field.value).toBe('Auto');
    await user.click(field);
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('Auto');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange.mock.calls).toEqual([[8]]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows a dash for several sizes, and takes one for all of them', async () => {
    const { field, onChange, user } = setup({ value: undefined });
    expect(field.value).toBe('–');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Larger' }).disabled).toBe(true);
    await user.click(field);
    await user.keyboard('20{Enter}');
    expect(onChange.mock.calls).toEqual([[20]]);
  });

  it('steps through the list, and past its ends', async () => {
    expect([stepFontSize(14, 1), stepFontSize(14, -1), stepFontSize(13, 1), stepFontSize(96, 1), stepFontSize(8, -1), stepFontSize(1, -1)]).toEqual([18, 12, 14, 108, 7, 1]);
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Larger' }));
    await user.click(screen.getByRole('button', { name: 'Smaller' }));
    expect(onChange.mock.calls).toEqual([[18], [12]]);
  });
});
