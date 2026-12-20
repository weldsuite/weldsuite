import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { RecordingTabStrip } from './recording-layout';

const TABS = [
  { id: 'elements', label: 'Elements' },
  { id: 'scroll', label: 'Scroll', title: 'Scroll depth' },
  { id: 'info', label: 'Info' },
  { id: 'ai', label: 'AI', title: 'AI summary' },
];

/** A stand-in for the browser's IntersectionObserver: the test says which tabs are fully in view. */
let report: (entries: { target: Element; intersectionRatio: number }[]) => void = () => undefined;
class FakeIntersectionObserver {
  constructor(callback: typeof report) {
    report = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

function strip(value = 'elements') {
  return <RecordingTabStrip tabs={TABS} value={value} onValueChange={() => undefined} label="Heatmap details" idPrefix="hm" />;
}

describe('RecordingTabStrip', () => {
  beforeEach(() => vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('scrolls tabs that do not fit instead of cutting them off, and marks the edges with more tabs beyond them', () => {
    render(strip());
    const list = screen.getByRole('tablist', { name: 'Heatmap details' });
    expect(list.className).toContain('overflow-x-auto');
    expect(list.hasAttribute('data-more-end')).toBe(false);

    const tabs = screen.getAllByRole('tab');
    act(() => report([{ target: tabs[3]!, intersectionRatio: 0.4 }]));
    expect(list.hasAttribute('data-more-end')).toBe(true);
    expect(list.hasAttribute('data-more-start')).toBe(false);

    act(() => report([{ target: tabs[0]!, intersectionRatio: 0.5 }, { target: tabs[3]!, intersectionRatio: 1 }]));
    expect(list.hasAttribute('data-more-start')).toBe(true);
    expect(list.hasAttribute('data-more-end')).toBe(false);
  });

  it('shows a short tab’s full name on hover', () => {
    render(strip());
    expect(screen.getByRole('tab', { name: 'AI' }).getAttribute('title')).toBe('AI summary');
    expect(screen.getByRole('tab', { name: 'Info' }).hasAttribute('title')).toBe(false);
  });

  it('scrolls the selected tab into view when it is cut off', () => {
    const { rerender } = render(strip());
    const list = screen.getByRole('tablist');
    let scrolled = 0;
    Object.defineProperty(list, 'scrollLeft', { get: () => scrolled, set: (next: number) => (scrolled = next), configurable: true });
    list.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 32, width: 300, height: 32, x: 0, y: 0, toJSON: () => ({}) });
    screen.getByRole('tab', { name: 'AI' }).getBoundingClientRect = () => ({ left: 320, right: 360, top: 0, bottom: 32, width: 40, height: 32, x: 320, y: 0, toJSON: () => ({}) });

    rerender(strip('ai'));
    expect(scrolled).toBe(60);
  });
});
