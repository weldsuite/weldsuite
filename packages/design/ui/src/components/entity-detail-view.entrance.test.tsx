import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailView } from './entity-detail-view';

const animate = vi.fn();
let now = 10_000;
let reducedMotion = false;

const panel = (id: string) => (
  <EntityDetailView key={id} mode="panel" isOpen title={id} onClose={() => {}}>
    {id}
  </EntityDetailView>
);

beforeEach(() => {
  now += 10_000;
  reducedMotion = false;
  animate.mockReset();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  Element.prototype.animate = animate;
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion, addEventListener: () => {}, removeEventListener: () => {} }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // @ts-expect-error jsdom has no Web Animations: take the stub away again.
  delete Element.prototype.animate;
});

describe('EntityDetailView entrance', () => {
  it('slides in when it opens', () => {
    render(panel('Anna'));
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('stays still when it replaces another panel', () => {
    const { rerender } = render(panel('Anna'));
    rerender(panel('Bram'));
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('slides in again once the page had no panel for a while', () => {
    const { rerender } = render(panel('Anna'));
    rerender(<div />);
    act(() => {
      now += 5_000;
    });
    rerender(panel('Bram'));
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it('does not move for people who prefer reduced motion', () => {
    reducedMotion = true;
    render(panel('Anna'));
    expect(animate).not.toHaveBeenCalled();
  });
});
