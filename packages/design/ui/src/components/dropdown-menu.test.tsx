/**
 * A checkbox item shows "on" as a check mark at the end of the row, or as a
 * switch for a setting; either way it stays a checkbox item.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './dropdown-menu';

function Menu({ checked, indicator, onCheckedChange = () => undefined }: Readonly<{
  checked: boolean;
  indicator?: 'check' | 'switch';
  onCheckedChange?: (checked: boolean) => void;
}>) {
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger>Status</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuCheckboxItem checked={checked} indicator={indicator} onCheckedChange={onCheckedChange}>
          Take calls
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe('DropdownMenuCheckboxItem', () => {
  beforeAll(() => {
    // Radix measures the trigger; jsdom has no ResizeObserver.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  afterEach(cleanup);

  it('shows a check mark when on, by default', () => {
    render(<Menu checked />);
    const item = screen.getByRole('menuitemcheckbox', { name: 'Take calls' });
    expect(item.getAttribute('aria-checked')).toBe('true');
    expect(item.querySelector('svg')).not.toBeNull();
    expect(item.querySelector('[data-slot="dropdown-menu-switch"]')).toBeNull();
  });

  it('shows a switch instead, hidden from assistive technology, that follows the state', () => {
    const { rerender } = render(<Menu checked indicator="switch" />);
    const item = screen.getByRole('menuitemcheckbox', { name: 'Take calls' });
    const toggle = item.querySelector('[data-slot="dropdown-menu-switch"]');
    expect(toggle?.getAttribute('data-state')).toBe('checked');
    expect(toggle?.getAttribute('aria-hidden')).toBe('true');
    expect(item.querySelector('svg')).toBeNull();

    rerender(<Menu checked={false} indicator="switch" />);
    expect(screen.getByRole('menuitemcheckbox').getAttribute('aria-checked')).toBe('false');
    expect(item.querySelector('[data-slot="dropdown-menu-switch"]')?.getAttribute('data-state')).toBe('unchecked');
  });

  it('turns the setting on when chosen', () => {
    const onCheckedChange = vi.fn();
    render(<Menu checked={false} indicator="switch" onCheckedChange={onCheckedChange} />);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Take calls' }));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
