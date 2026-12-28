import { OBJECT } from '@weldsuite/docs-engine';
import { describe, expect, it } from 'vitest';
import { newPresentation } from '../model/defaults';
import { textStoryId } from '../model/presentation';
import { applyOp } from '../ops/apply';
import { counterIds } from '../test-support';
import { addSlide, copyElements, groupElements, insertElements, pasteElements, placeInPlaceholder, setStoryText, type NewElement } from './commands';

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

describe('copyElements and pasteElements', () => {
  const shape = (x: number, text?: string): NewElement => ({ type: 'shape', x, y: 0, w: 10, h: 10, ...(text ? { text: { text } } : {}) });

  it('keeps a group with its contents and text, and glues connectors to the copies', () => {
    const { p, slide } = contentSlide();
    const made = insertElements(p, slide, [shape(0, 'One'), shape(50)]);
    applyOp(p, made.op);
    const [one, two] = made.ids as [string, string];
    const line = insertElements(p, slide, [
      { type: 'connector', x: 10, y: 5, w: 40, h: 0, start: { x: 10, y: 5, el: one, site: 3 }, end: { x: 50, y: 5, el: two } },
    ]);
    applyOp(p, line.op);
    const grouped = groupElements(p, [one, line.ids[0]!]);
    applyOp(p, grouped.op);

    const pasted = pasteElements(p, slide, copyElements(p, [grouped.group!]), () => ({ dx: 5, dy: 7 }));
    applyOp(p, pasted.op);
    expect(pasted.ids).toHaveLength(1);
    const [copy, connector] = p.children(pasted.ids[0]!);
    expect(copy).toMatchObject({ x: 5, y: 7 });
    expect(p.text.stories.get(textStoryId(copy!.id))?.text()).toContain('One');
    // The end on the shape that was not copied is free.
    expect(connector?.start).toEqual({ x: 15, y: 12, el: copy!.id, site: 3 });
    expect(connector?.end).toEqual({ x: 55, y: 12 });
  });

  it('keeps a table with its rows and columns, under the id of the new element', () => {
    const { p, slide } = contentSlide();
    const data = { rows: [{ id: 'r1', height: 20 }], cols: [{ id: 'k1', width: 50 }, { id: 'k2', width: 50 }] };
    const text = { text: OBJECT, objects: [[0, { kind: 'table' as const, id: 'tbl1' }]] as [number, { kind: 'table'; id: string }][], tables: { tbl1: data } };
    applyOp(p, insertElements(p, slide, [{ type: 'table', x: 0, y: 0, w: 100, h: 20, text }], {}, () => 'tbl1').op);
    const { op, ids } = pasteElements(p, slide, copyElements(p, ['tbl1']));
    applyOp(p, op);
    const table = p.text.tables.get(ids[0]!);
    expect([table?.rows.length, table?.cols.length]).toEqual([1, 2]);
    expect(p.text.tables.get('tbl1')).toBeDefined();
  });

  it('does nothing without elements', () => {
    const { p, slide } = contentSlide();
    expect(pasteElements(p, slide, copyElements(p, ['gone'])).ids).toEqual([]);
  });
});
