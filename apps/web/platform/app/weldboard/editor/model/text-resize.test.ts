import { describe, expect, it } from 'vitest';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { Board, emptySnapshot, makeShape, makeText, rotatePoint, type BoardElement, type Point } from '@weldsuite/board-engine';
import { BoardController } from './board-controller';
import { Interactions, type PointerInfo, type ResizeHandle } from './interactions';

const TEXT = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau';

/** A board at zoom 1 (screen points are board points) with one wrapped text box, selected. */
function boardWithText(patch: Partial<BoardElement> = {}) {
  const board = Board.fromSnapshot(emptySnapshot());
  board.elements.set('t1', { ...makeText(100, 100, TEXT, { order: 'a0' }, { id: 't1', w: 300 }), ...patch });
  const c = new BoardController(board, { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });
  c.setViewport(4000, 3000);
  c.setCamera({ x: 0, y: 0, zoom: 1 });
  // A change of width fits the box to its text, as typing it would have.
  c.apply({ type: 'set', id: 't1', patch: { w: 280 } });
  c.select(['t1']);
  return { c, ia: new Interactions(c), el: () => c.board.get('t1')! };
}

const at = (p: Point, mods: Partial<PointerInfo> = {}): PointerInfo => ({ screen: p, button: 0, shift: false, alt: false, mod: false, pressure: 0.5, pointerType: 'mouse', ...mods });

/** Where a handle of the element is on the board, turned with it. */
function handleAt(el: BoardElement, handle: ResizeHandle): Point {
  const x = handle.includes('w') ? el.x : handle.includes('e') ? el.x + el.w : el.x + el.w / 2;
  const y = handle.includes('n') ? el.y : handle.includes('s') ? el.y + el.h : el.y + el.h / 2;
  return rotatePoint({ x, y }, { x: el.x + el.w / 2, y: el.y + el.h / 2 }, el.rotation ?? 0);
}

const lines = (el: BoardElement) => Math.round(el.h / ((el.fontSize ?? 16) * 1.3));

describe('dragging a corner of a text box', () => {
  it('makes the text bigger, never smaller, when dragged far to the right on the same line', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at(corner));
    let last = start.fontSize!;
    for (const dx of [50, 150, 300, 600, 1200]) {
      ia.move(at({ x: corner.x + dx, y: corner.y }));
      expect(el().fontSize!).toBeGreaterThan(last);
      last = el().fontSize!;
    }
    ia.up(at({ x: corner.x + 1200, y: corner.y }));
    // The lines break where they did: the box keeps its shape.
    expect(lines(el())).toBe(lines(start));
    expect(el().h / el().w).toBeCloseTo(start.h / start.w, 1);
    expect({ x: el().x, y: el().y }).toEqual({ x: start.x, y: start.y });
  });

  it('keeps growing when the pointer follows the corner as the box changes', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at(corner));
    for (const dx of [50, 150, 300, 450, 600, 900]) ia.move(at({ x: corner.x + dx, y: handleAt(el(), 'se').y }));
    expect(el().fontSize!).toBeGreaterThan(start.fontSize! * 2);
    expect(lines(el())).toBe(lines(start));
  });

  it('hardly changes the size when the pointer strays off the line', () => {
    const { ia, el } = boardWithText({ text: { text: 'One line', marks: [] } });
    const corner = handleAt(el(), 'se');
    ia.down(at(corner));
    ia.move(at({ x: corner.x + 100, y: corner.y }));
    const straight = el().fontSize!;
    ia.move(at({ x: corner.x + 100, y: corner.y - 6 }));
    expect(Math.abs(el().fontSize! - straight)).toBeLessThan(0.5);
    ia.move(at({ x: corner.x + 100, y: corner.y + 6 }));
    expect(Math.abs(el().fontSize! - straight)).toBeLessThan(0.5);
  });

  it('makes the text smaller when dragged back in, down to a smallest size', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at(corner));
    ia.move(at({ x: corner.x - start.w / 2, y: corner.y - start.h / 2 }));
    expect(el().fontSize).toBe(start.fontSize! / 2);
    expect(el().w).toBeCloseTo(start.w / 2);
    ia.move(at({ x: start.x - 500, y: start.y - 500 }));
    expect(el().fontSize).toBe(4);
    expect(lines(el())).toBe(lines(start));
  });

  it.each<[ResizeHandle, ResizeHandle]>([
    ['se', 'nw'],
    ['nw', 'se'],
    ['ne', 'sw'],
    ['sw', 'ne'],
  ])('leaves the opposite corner where it is (%s, turned)', (handle, opposite) => {
    const { ia, el } = boardWithText({ rotation: 0.6 });
    const corner = handleAt(el(), handle);
    const fixed = handleAt(el(), opposite);
    ia.down(at(corner));
    for (const [dx, dy] of [[80, 40], [200, 90], [-60, -20]] as const) {
      ia.move(at({ x: corner.x + dx, y: corner.y + dy }));
      const now = handleAt(el(), opposite);
      expect(now.x).toBeCloseTo(fixed.x, 6);
      expect(now.y).toBeCloseTo(fixed.y, 6);
    }
  });

  it('scales about the centre with Alt', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at(corner, { alt: true }));
    ia.move(at({ x: corner.x + start.w / 4, y: corner.y + start.h / 4 }, { alt: true }));
    expect(el().fontSize).toBe(start.fontSize! * 1.5);
    expect(el().x + el().w / 2).toBeCloseTo(start.x + start.w / 2);
    expect(el().y + el().h / 2).toBeCloseTo(start.y + start.h / 2);
  });

  it('does not jump when the handle is taken a little off its centre', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at({ x: corner.x + 5, y: corner.y + 4 }));
    ia.move(at({ x: corner.x + 5, y: corner.y + 4 }));
    expect(el()).toEqual(start);
  });

  it('is one step to undo', () => {
    const { c, ia, el } = boardWithText();
    const start = el();
    const corner = handleAt(start, 'se');
    ia.down(at(corner));
    for (const dx of [10, 60, 140]) ia.move(at({ x: corner.x + dx, y: corner.y + dx / 2 }));
    ia.up(at({ x: corner.x + 140, y: corner.y + 70 }));
    expect(el().fontSize!).toBeGreaterThan(start.fontSize!);
    c.undo();
    expect(el()).toEqual(start);
  });
});

describe('dragging a side of a text box', () => {
  it('changes the width only: the size stays and the height follows the lines', () => {
    const { ia, el } = boardWithText();
    const start = el();
    const side = handleAt(start, 'e');
    ia.down(at(side));
    ia.move(at({ x: side.x + 600, y: side.y + 20 }));
    expect(el().fontSize).toBe(start.fontSize);
    expect(el().w).toBe(start.w + 600);
    expect(lines(el())).toBeLessThan(lines(start));
    ia.move(at({ x: side.x - 100, y: side.y }));
    expect(el().fontSize).toBe(start.fontSize);
    expect(lines(el())).toBeGreaterThan(lines(start));
  });

  it('never gets narrower than a character', () => {
    const { ia, el } = boardWithText();
    const start = el();
    for (const handle of ['e', 'w'] as const) {
      const side = handleAt(el(), handle);
      ia.down(at(side));
      ia.move(at({ x: side.x + (handle === 'e' ? -2000 : 2000), y: side.y }));
      ia.up(at({ x: side.x, y: side.y }));
      expect(el().w).toBe(start.fontSize);
    }
  });

  it('keeps a turned box where it is as its lines come and go', () => {
    const { ia, el } = boardWithText({ rotation: 0.6 });
    const fixed = handleAt(el(), 'nw');
    const side = handleAt(el(), 'e');
    const along = rotatePoint({ x: 600, y: 0 }, { x: 0, y: 0 }, 0.6);
    const before = lines(el());
    ia.down(at(side));
    ia.move(at({ x: side.x + along.x, y: side.y + along.y }));
    expect(lines(el())).toBeLessThan(before);
    const now = handleAt(el(), 'nw');
    expect(now.x).toBeCloseTo(fixed.x, 6);
    expect(now.y).toBeCloseTo(fixed.y, 6);
  });
});

describe('resizing anything else', () => {
  it('still follows the pointer on both sides of a shape', () => {
    const board = Board.fromSnapshot(emptySnapshot());
    board.elements.set('s1', makeShape('rectangle', 0, 0, 160, 100, { order: 'a0' }, { id: 's1' }));
    const c = new BoardController(board, { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });
    c.setViewport(1200, 800);
    c.setCamera({ x: 0, y: 0, zoom: 1 });
    c.select(['s1']);
    const ia = new Interactions(c);
    ia.down(at({ x: 160, y: 100 }));
    ia.move(at({ x: 260, y: 70 }));
    expect(c.board.get('s1')).toMatchObject({ x: 0, y: 0, w: 260, h: 70 });
  });
});
