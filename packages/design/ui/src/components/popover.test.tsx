import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from './popover';

function Anchored() {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <Popover open>
      <PopoverAnchor asChild>
        <button type="button">Seats</button>
      </PopoverAnchor>
      <div data-testid="slot" ref={setSlot} />
      <PopoverContent container={slot} aria-label="Limit">
        Up to 10 seats
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  );
}

describe('Popover', () => {
  beforeAll(() => {
    // Radix measures the anchor; jsdom has no ResizeObserver.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  afterEach(cleanup);

  it('renders into the given container, with an arrow in its fill and border', () => {
    render(<Anchored />);
    const content = screen.getByRole('dialog', { name: 'Limit' });
    expect(screen.getByTestId('slot').contains(content)).toBe(true);

    const arrow = content.querySelector('[data-slot="popover-arrow"]');
    expect(arrow?.tagName.toLowerCase()).toBe('svg');
    expect(arrow?.getAttribute('aria-hidden')).toBe('true');
    expect(arrow?.querySelector('.fill-popover')).not.toBeNull();
    expect(arrow?.querySelector('.stroke-border')).not.toBeNull();
  });
});
