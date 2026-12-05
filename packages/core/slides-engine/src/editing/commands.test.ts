import { describe, expect, it } from 'vitest';
import { newPresentation } from '../model/defaults';
import { textStoryId } from '../model/presentation';
import { applyOp } from '../ops/apply';
import { counterIds } from '../test-support';
import { addSlide, placeInPlaceholder, setStoryText, type NewElement } from './commands';

function contentSlide() {
  const makeId = counterIds('c_');
  const p = newPresentation({}, makeId);
  const added = addSlide(p, { after: p.slides()[0]!.id }, makeId);
  applyOp(p, added.op);
  const body = p.elements(added.slide).find((el) => el.placeholder && ['obj', 'body'].includes(el.placeholder.type));
  if (!body) throw new Error('the default new slide has no content placeholder');
  return { p, slide: added.slide, body };
}

const chart: NewElement = { type: 'chart', x: 0, y: 0, w: 400, h: 300 };

describe('placeInPlaceholder', () => {
  it('puts a chart in the empty content placeholder, which it replaces', () => {
    const { p, slide, body } = contentSlide();
    const placed = placeInPlaceholder(p, slide, chart);
    expect(placed.replaces).toBe(body.id);
    expect([placed.element.x, placed.element.y, placed.element.w, placed.element.h]).toEqual([body.x, body.y, body.w, body.h]);
  });

  it('leaves a placeholder that has text alone', () => {
    const { p, slide, body } = contentSlide();
    applyOp(p, setStoryText(p, textStoryId(body.id), 'Keep me'));
    const placed = placeInPlaceholder(p, slide, chart);
    expect(placed.replaces).toBeNull();
    expect(placed.element).toBe(chart);
  });

  it('keeps a picture’s shape, centred in the placeholder', () => {
    const { p, slide, body } = contentSlide();
    const placed = placeInPlaceholder(p, slide, { type: 'picture', x: 0, y: 0, w: 100, h: 100, picture: { src: 'drive:fil_1' } } as NewElement);
    const side = Math.min(body.w, body.h);
    expect(placed.element.w).toBeCloseTo(side, 1);
    expect(placed.element.h).toBeCloseTo(side, 1);
    expect(placed.element.x + placed.element.w / 2).toBeCloseTo(body.x + body.w / 2, 1);
  });

  it('places shapes where they were asked to go', () => {
    const { p, slide } = contentSlide();
    const shape: NewElement = { type: 'shape', x: 5, y: 5, w: 10, h: 10 };
    expect(placeInPlaceholder(p, slide, shape)).toEqual({ element: shape, replaces: null });
  });
});
