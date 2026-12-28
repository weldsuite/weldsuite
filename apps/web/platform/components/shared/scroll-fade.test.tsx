import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

import { ScrollFade } from './scroll-fade';

const { scrollBack, scrollMore } = en.weldboard.editor;
let report: (entries: { target: Element; intersectionRatio: number }[]) => void;
let watched: Element[];

beforeEach(() => {
  watched = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof report) {
        report = callback;
      }
      observe = (el: Element) => watched.push(el);
      disconnect = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A row 300 wide with 1000 to show, scrolled to `left`. */
function row(props: { wheelScrolls?: boolean } = {}, left = 0) {
  render(<ScrollFade {...props}><button type="button">Item</button></ScrollFade>);
  const el = screen.getByRole('button', { name: 'Item' }).parentElement!;
  Object.defineProperties(el, { scrollWidth: { value: 1000 }, clientWidth: { value: 300 } });
  el.scrollLeft = left;
  el.scrollBy = vi.fn() as unknown as typeof el.scrollBy;
  return el;
}

describe('ScrollFade', () => {
  it('fades and offers to scroll only where there is more', async () => {
    const el = row();
    const [first, last] = watched as [Element, Element];
    act(() => report([{ target: first, intersectionRatio: 1 }, { target: last, intersectionRatio: 0 }]));
    expect(screen.queryByRole('button', { name: scrollBack })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: scrollMore }));
    expect(el.scrollBy).toHaveBeenLastCalledWith({ left: 210, behavior: 'smooth' });

    act(() => report([{ target: first, intersectionRatio: 0 }, { target: last, intersectionRatio: 1 }]));
    expect(screen.queryByRole('button', { name: scrollMore })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: scrollBack }));
    expect(el.scrollBy).toHaveBeenLastCalledWith({ left: -210, behavior: 'smooth' });
  });

  it('scrolls with the mouse wheel when asked to, and leaves the wheel to the page at its end', () => {
    const el = row({ wheelScrolls: true });
    const wheel = (init: WheelEventInit) => {
      const event = createEvent.wheel(el, init);
      fireEvent(el, event);
      return event.defaultPrevented;
    };
    expect(wheel({ deltaY: 50 })).toBe(true);
    expect(el.scrollLeft).toBe(50);
    // Lines, as Firefox counts them.
    expect(wheel({ deltaY: 2, deltaMode: 1 })).toBe(true);
    expect(el.scrollLeft).toBe(82);
    expect(wheel({ deltaX: 60, deltaY: 10 })).toBe(false);
    el.scrollLeft = 700;
    expect(wheel({ deltaY: 50 })).toBe(false);
    el.scrollLeft = 0;
    expect(wheel({ deltaY: -50 })).toBe(false);
  });

  it('leaves the wheel alone otherwise', () => {
    const el = row();
    fireEvent.wheel(el, { deltaY: 50 });
    expect(el.scrollLeft).toBe(0);
  });
});
