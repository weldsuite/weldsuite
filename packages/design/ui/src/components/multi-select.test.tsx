import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MultiSelect } from './multi-select';

afterEach(cleanup);

// The open list measures itself and scrolls to its first item; jsdom does neither.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => undefined;
});

const OPTIONS = [
  { value: 'ann', label: 'Ann Smit' },
  { value: 'bo', label: 'Bo de Vries' },
];

describe('MultiSelect', () => {
  it('announces an error and the text that explains it', () => {
    render(
      <>
        <MultiSelect options={OPTIONS} value={[]} onChange={() => {}} aria-label="People" aria-describedby="people-error" aria-invalid />
        <p id="people-error">Pick at least one person</p>
      </>,
    );
    const trigger = screen.getByRole('combobox', { name: 'People' });
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    expect(trigger.getAttribute('aria-describedby')).toBe('people-error');
    expect(trigger.parentElement?.classList.contains('border-destructive')).toBe(true);
  });

  it('leaves the error attributes off a valid field', () => {
    render(<MultiSelect options={OPTIONS} value={['bo']} onChange={() => {}} aria-label="People" />);
    const trigger = screen.getByRole('combobox', { name: 'People' });
    expect(trigger.hasAttribute('aria-invalid')).toBe(false);
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(trigger.parentElement?.classList.contains('border-destructive')).toBe(false);
  });

  it('leaves the search to the caller, and names the choices that are not listed', async () => {
    const onSearchChange = vi.fn();
    const user = userEvent.setup();
    render(
      <MultiSelect
        options={OPTIONS}
        selectedOptions={[{ value: 'zoe', label: 'Zoe Bakker' }]}
        value={['zoe']}
        onChange={() => {}}
        onSearchChange={onSearchChange}
        searchPlaceholder="Find"
      />,
    );
    await user.click(screen.getByRole('combobox', { name: /Zoe Bakker/ }));
    await user.type(screen.getByPlaceholderText('Find'), 'xy');
    expect(onSearchChange).toHaveBeenLastCalledWith('xy');
    // Shown as given, not filtered here.
    expect(screen.getByRole('option', { name: 'Ann Smit' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(onSearchChange).toHaveBeenLastCalledWith('');
  });
});
