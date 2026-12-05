import { describe, expect, it } from 'vitest';
import { MULTI_CLICK_MS, countClick, newClickTracker } from './click-count';

describe('countClick', () => {
  it('counts a double and a triple click on the same spot, then starts over', () => {
    const t = newClickTracker();
    expect(countClick(t, 1000, 10, 10)).toBe(1);
    expect(countClick(t, 1200, 11, 9)).toBe(2);
    expect(countClick(t, 1400, 10, 10)).toBe(3);
    expect(countClick(t, 1500, 10, 10)).toBe(1);
  });

  it('starts over after a pause or a move', () => {
    const t = newClickTracker();
    countClick(t, 0, 10, 10);
    expect(countClick(t, MULTI_CLICK_MS + 1, 10, 10)).toBe(1);
    expect(countClick(t, MULTI_CLICK_MS + 100, 40, 10)).toBe(1);
  });
});
