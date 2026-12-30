import { describe, expect, it } from 'vitest';
import { PX_PER_PT, canvasLayout, zoomBesideCards, zoomToFit } from './canvas-layout';

/** A4, in points. */
const PAGE = 595;

describe('the comment cards beside the pages', () => {
  it('leave the pages at 100% where both fit', () => {
    expect(zoomBesideCards(1300, PAGE)).toBe(1);
  });

  it('fit on a small laptop: the pages a little smaller, the cards narrower', () => {
    const canvas = 1000;
    const zoom = zoomBesideCards(canvas, PAGE);
    expect(zoom).toBeLessThan(1);
    expect(zoom).toBeGreaterThan(0.8);
    const layout = canvasLayout(canvas, PAGE * PX_PER_PT * zoom, true);
    expect(layout.width).toBeLessThanOrEqual(canvas);
    expect(layout.cardsWidth).toBeGreaterThanOrEqual(240);
  });

  it('do not shrink the pages on a phone, where they never fit', () => {
    expect(zoomBesideCards(390, PAGE)).toBe(1);
  });
});

describe('zoomToFit', () => {
  const A4 = 595;

  it('shows the page at 100% where it fits, and smaller where it does not', () => {
    expect(zoomToFit(1000, A4)).toBe(1);
    expect(zoomToFit(616, A4)).toBe(0.73);
  });

  it('keeps the page readable on a phone, which scrolls instead', () => {
    expect(zoomToFit(375, A4)).toBe(1);
  });
});
