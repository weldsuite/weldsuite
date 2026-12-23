import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip, TooltipContent, TooltipGroup, TooltipTrigger } from './tooltip';

// The tooltip's positioning measures itself; jsdom has no ResizeObserver.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Tip({ label }: { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger>{label}</TooltipTrigger>
      <TooltipContent>{`${label} tip`}</TooltipContent>
    </Tooltip>
  );
}

/** Radix opens a tooltip on a mouse pointer moving over its trigger. */
function hover(el: HTMLElement) {
  fireEvent.pointerMove(el, { pointerType: 'mouse' });
}

const shown = (label: string) => screen.queryAllByText(`${label} tip`).length > 0;

describe('TooltipGroup', () => {
  it('makes its tooltips wait before they show', () => {
    vi.useFakeTimers();
    render(
      <TooltipGroup delayDuration={500}>
        <Tip label="Bold" />
      </TooltipGroup>,
    );
    hover(screen.getByText('Bold'));
    act(() => vi.advanceTimersByTime(300));
    expect(shown('Bold')).toBe(false);
    act(() => vi.advanceTimersByTime(300));
    expect(shown('Bold')).toBe(true);
  });

  it('leaves a tooltip outside a group showing straight away', () => {
    vi.useFakeTimers();
    render(<Tip label="Italic" />);
    hover(screen.getByText('Italic'));
    act(() => vi.advanceTimersByTime(0));
    expect(shown('Italic')).toBe(true);
  });
});
