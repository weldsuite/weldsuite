import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@weldsuite/ui/components/tooltip';
import { ToolbarIconMenu } from './toolbar-icon-menu';

afterEach(cleanup);
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('ToolbarIconMenu', () => {
  it('shows its choices as named icons, and is walked left and right', async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(
      <TooltipProvider>
        <ToolbarIconMenu
          label="Align"
          trigger="="
          items={['Left', 'Centre', 'Right'].map((label) => ({ key: label, label, icon: <svg />, checked: label === 'Left', onSelect: () => pick(label) }))}
        />
      </TooltipProvider>,
    );
    screen.getByRole('button', { name: 'Align' }).focus();
    await user.keyboard('{Enter}');
    const icons = await screen.findAllByRole('menuitemradio');
    expect(icons.map((icon) => [icon.getAttribute('aria-label'), icon.getAttribute('aria-checked')])).toEqual([['Left', 'true'], ['Centre', 'false'], ['Right', 'false']]);
    expect(document.activeElement).toBe(icons[0]);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(icons[2]);
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    expect(pick.mock.calls).toEqual([['Centre']]);
  });
});
