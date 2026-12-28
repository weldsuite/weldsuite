import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlideIndicator } from './glide-indicator';

const animate = vi.fn();
let reducedMotion = false;

/** jsdom has no layout: every box is where its item's index puts it, 40px a row. */
function boxOf(this: Element): DOMRect {
  const row = Number(this.closest('[data-row]')?.getAttribute('data-row') ?? 0);
  return new DOMRect(0, row * 40, 100, 32);
}

function Menu({ active, scope }: Readonly<{ active: number; scope?: string }>) {
  return (
    <nav data-glide>
      {[0, 1, 2].map((row) => (
        <div key={row} data-row={row}>
          {row === active && <GlideIndicator scope={scope} />}
        </div>
      ))}
    </nav>
  );
}

beforeEach(() => {
  reducedMotion = false;
  animate.mockReset();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(boxOf);
  Element.prototype.animate = animate;
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // @ts-expect-error jsdom has no Web Animations: take the stub away again.
  delete Element.prototype.animate;
});

describe('GlideIndicator', () => {
  it('appears in place the first time', () => {
    render(<Menu active={0} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('travels from the item that was active before', () => {
    const { rerender } = render(<Menu active={0} />);
    rerender(<Menu active={2} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![0][0].transform).toBe('translate(0px, -80px) scale(1, 1)');
  });

  it('starts in place when the container shows another list', () => {
    const { rerender } = render(<Menu active={0} scope="weldcrm" />);
    rerender(<Menu active={2} scope="weldflow" />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('does not travel for people who prefer reduced motion', () => {
    reducedMotion = true;
    const { rerender } = render(<Menu active={0} />);
    rerender(<Menu active={2} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
