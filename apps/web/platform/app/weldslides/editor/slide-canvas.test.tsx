import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { newPicture, newTableFrame, newTextBox, plainContent } from './model/shapes';
import { SlidesController } from './model/slides-controller';
import { EditorEnvContext, type EditorEnv } from './editor-env';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const format = (text: string, values: Record<string, unknown> = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
  return { useI18n: () => ({ t: en, language: 'en', format }) };
});
// No canvas to measure text with in jsdom: 6 points a character, as below.
vi.mock('@weldsuite/slides-renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/slides-renderer')>()),
  slideMeasurer: () => ({
    measure: (text: string) => text.length * 6,
    metrics: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
  }),
}));

import { SlideCanvas } from './slide-canvas';

const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

/** jsdom has no pointer capture. */
const capture = ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture'] as const;
const before = capture.map((name) => [name, Element.prototype[name]] as const);
const nativePointerEvent = globalThis.PointerEvent;

/** jsdom has no PointerEvent either: without one, `button` and the coordinates never reach the handlers. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
    this.isPrimary = init.isPrimary ?? true;
  }
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  globalThis.PointerEvent ??= TestPointerEvent as unknown as typeof PointerEvent;
});

afterAll(() => {
  for (const [name, fn] of before) Object.assign(Element.prototype, { [name]: fn });
  globalThis.PointerEvent = nativePointerEvent;
});

/** A deck at 100% (jsdom boxes are all at 0, 0: client points are slide points) with a text box selected. */
function setup() {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
  ctl.setZoom(1);
  const [id] = ctl.insert([{ ...newTextBox({ x: 300, y: 200, w: 360, h: 60 }), text: plainContent('Hello') }], { edit: false });
  render(
    <EditorEnvContext.Provider value={env}>
      <SlideCanvas controller={ctl} keyHooks={{ present: vi.fn() }} onFiles={vi.fn()} menuActions={{ replacePicture: vi.fn() }} />
    </EditorEnvContext.Provider>,
  );
  return { ctl, id: id! };
}

const pointer = (x: number, y: number) => ({ button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });

describe('SlideCanvas selection', () => {
  it('clears the selection on a press on the empty slide', () => {
    const { ctl } = setup();
    expect(ctl.selected).toHaveLength(1);

    // Empty slide, far from the text box.
    const frame = document.querySelector('[data-slot="slide-frame"]')!;
    fireEvent.pointerDown(frame, pointer(900, 500));
    fireEvent.pointerUp(frame, pointer(900, 500));
    expect(ctl.selected).toEqual([]);
  });

  it('shows no handles while the text is typed in', () => {
    const { ctl, id } = setup();
    act(() => ctl.startEditing(id));
    expect(ctl.editing?.owner).toBe(id);
    expect(document.querySelector('[data-handle]')).toBeNull();
  });

  it('resizes the selection with a handle', () => {
    const { ctl, id } = setup();
    const east = document.querySelector('[data-handle="e"]')!;
    const frame = document.querySelector('[data-slot="slide-frame"]')!;

    fireEvent.pointerDown(east, pointer(660, 230));
    fireEvent.pointerMove(frame, pointer(700, 230));
    expect(ctl.element(id)?.w).toBe(400);
    fireEvent.pointerMove(frame, pointer(720, 230));
    fireEvent.pointerUp(frame, pointer(720, 230));
    expect(ctl.element(id)?.w).toBe(420);
  });
});

const frame = () => document.querySelector('[data-slot="slide-frame"]')!;
const handle = (name: string) => document.querySelector(`[data-handle="${name}"]`)!;
type Keys = { shiftKey?: boolean; altKey?: boolean };

/** Presses on `from` (an element, or the slide), goes through the points and lets go at the last. */
function drag(on: Element, points: [number, number][], keys: Keys = {}) {
  const [first, ...rest] = points;
  fireEvent.pointerDown(on, { ...pointer(...first!), ...keys });
  for (const p of rest) fireEvent.pointerMove(frame(), { ...pointer(...p), ...keys });
  fireEvent.pointerUp(frame(), pointer(...points.at(-1)!));
}

describe('SlideCanvas dragging an element', () => {
  it('moves it once the pointer has gone far enough, and along one axis with Shift', () => {
    const { ctl, id } = setup();
    ctl.snap = false;
    drag(frame(), [[400, 230], [401, 231]]);
    expect(ctl.element(id)).toMatchObject({ x: 300, y: 200 });
    // Elsewhere in the box each time: a second press at the same place is a double click.
    drag(frame(), [[500, 230], [520, 240], [550, 270]]);
    expect(ctl.element(id)).toMatchObject({ x: 350, y: 240 });
    act(() => ctl.undo());
    expect(ctl.element(id)).toMatchObject({ x: 300, y: 200 });
    // Shift on the press would take the element out of the selection: held during the drag.
    fireEvent.pointerDown(frame(), pointer(400, 230));
    fireEvent.pointerMove(frame(), { ...pointer(440, 235), shiftKey: true });
    fireEvent.pointerUp(frame(), pointer(440, 235));
    expect(ctl.element(id)).toMatchObject({ x: 340, y: 200 });
  });

  it('snaps to the middle of the slide, unless Alt is held', () => {
    const { ctl, id } = setup();
    const middle = (ctl.p.props.width - 360) / 2;
    const to = 400 + middle - 300 + 3;
    drag(frame(), [[400, 230], [to, 260]], { altKey: true });
    expect(ctl.element(id)!.x).toBeCloseTo(middle + 3);
    act(() => ctl.undo());
    drag(frame(), [[400, 230], [to, 260]]);
    expect(ctl.element(id)!.x).toBeCloseTo(middle);
  });

  it('turns it with the handle above it, in steps of 15 degrees with Shift', () => {
    const { ctl, id } = setup();
    // The box is centred on 480, 230: straight to its right is a quarter turn.
    drag(handle('rotate'), [[480, 178], [700, 230]]);
    expect(ctl.element(id)!.rotation).toBeCloseTo(90);
    drag(handle('rotate'), [[480, 178], [700, 236]], { shiftKey: true });
    expect(ctl.element(id)!.rotation).toBe(90);
  });

  it('resizes several at once, each in proportion', () => {
    const { ctl, id } = setup();
    let other = '';
    act(() => {
      other = ctl.insert([newTextBox({ x: 300, y: 300, w: 180, h: 60 })], { edit: false })[0]!;
      ctl.select([id, other]);
    });
    drag(handle('e'), [[660, 280], [840, 280]]);
    expect(ctl.element(id)).toMatchObject({ x: 300, w: 540 });
    expect(ctl.element(other)).toMatchObject({ x: 300, w: 270 });
  });

  it('does nothing on a slide that can only be read', () => {
    const { ctl, id } = setup();
    act(() => ctl.setReadOnly(true));
    drag(frame(), [[400, 230], [480, 300]]);
    expect(ctl.element(id)).toMatchObject({ x: 300, y: 200 });
    expect(ctl.selected).toEqual([id]);
  });
});

describe('SlideCanvas choosing elements', () => {
  it('draws a marquee on the empty slide, which adds to the selection with Shift', () => {
    const { ctl, id } = setup();
    let other = '';
    act(() => {
      // Only the two boxes, without the layout's placeholders.
      ctl.select(ctl.topLevel().map((el) => el.id).filter((el) => el !== id));
      ctl.deleteSelected();
      other = ctl.insert([newTextBox({ x: 100, y: 400, w: 100, h: 50 })], { edit: false })[0]!;
    });
    drag(frame(), [[250, 150], [500, 230], [700, 300]]);
    expect(ctl.selected).toEqual([id]);
    drag(frame(), [[80, 380], [220, 480]], { shiftKey: true });
    expect([...ctl.selected].sort()).toEqual([id, other].sort());
  });

  it('adds and drops an element with Shift, and clears on a press beside the slide', () => {
    const { ctl, id } = setup();
    fireEvent.pointerDown(frame(), { ...pointer(400, 230), shiftKey: true });
    expect(ctl.selected).toEqual([]);
    fireEvent.pointerUp(frame(), pointer(400, 230));
    fireEvent.pointerDown(frame(), pointer(500, 230));
    fireEvent.pointerUp(frame(), pointer(500, 230));
    expect(ctl.selected).toEqual([id]);
    fireEvent.pointerDown(document.querySelector('[data-slot="slide-scroller"]')!.firstElementChild!, pointer(5, 5));
    expect(ctl.selected).toEqual([]);
  });
});

describe('SlideCanvas text', () => {
  it('edits the text on a double click, with the word selected, and selects by dragging', () => {
    const { ctl, id } = setup();
    act(() => ctl.stopEditing());
    drag(frame(), [[312, 212]]);
    drag(frame(), [[312, 212]]);
    expect(ctl.editing?.owner).toBe(id);
    expect(ctl.selectedText()).toBe('Hello');
    // From the start of the text to past its end.
    drag(frame(), [[302, 214], [650, 214]]);
    expect(ctl.selectedText()).toBe('Hello');
    // A click places the caret, and one with Shift selects up to there.
    drag(frame(), [[640, 215]]);
    expect(ctl.selectedText()).toBe('');
    drag(frame(), [[302, 216]], { shiftKey: true });
    expect(ctl.selectedText()).toBe('Hello');
  });
});

describe('SlideCanvas tables', () => {
  /** A 2 by 2 table, and the middle of a cell of it on the slide. */
  function withTable() {
    const { ctl } = setup();
    let id = '';
    act(() => {
      id = ctl.insertTable(newTableFrame(2, 2, { width: ctl.p.props.width, height: ctl.p.props.height }), 2, 2)!;
    });
    const at = (row: number, col: number): [number, number] => {
      const el = ctl.element(id)!;
      return [el.x + (el.w * (col + 0.5)) / 2, el.y + (el.h * (row + 0.5)) / 2];
    };
    return { ctl, id, at };
  }

  it('puts the caret in a cell, and selects a range by dragging or with Shift', () => {
    const { ctl, id, at } = withTable();
    drag(frame(), [at(1, 0)]);
    expect(ctl.editingCell()).toMatchObject({ table: id, row: 1, col: 0 });
    drag(frame(), [at(0, 0), at(1, 1)]);
    expect(ctl.cellRange).toMatchObject({ table: id, r1: 0, c1: 0, r2: 1, c2: 1 });
    // From the first cell of that range to the one pressed.
    drag(frame(), [at(0, 1)], { shiftKey: true });
    expect(ctl.cellRange).toMatchObject({ r1: 0, c1: 0, r2: 0, c2: 1 });
    // Dragged out and back: the caret again.
    drag(frame(), [at(1, 0), at(1, 1), at(1, 0)]);
    expect(ctl.cellRange).toBeNull();
    expect(ctl.editingCell()).toMatchObject({ row: 1, col: 0 });
    // From the cell being edited.
    drag(frame(), [at(1, 1)], { shiftKey: true });
    expect(ctl.cellRange).toMatchObject({ r1: 1, c1: 0, r2: 1, c2: 1 });
  });

  it('widens a column by its edge, and moves the table by its handle', () => {
    const { ctl, id, at } = withTable();
    drag(frame(), [at(0, 0)]);
    const { x, w } = ctl.element(id)!;
    const width = () => ctl.p.text.tables.get(id)!.cols[0]!.width!;
    const before = width();
    const edge = document.querySelector('[data-coledge="0"]')!;
    drag(edge, [[x + w / 2, 200], [x + w / 2 + 1, 200]]);
    expect(width()).toBe(before);
    drag(edge, [[x + w / 2, 200], [x + w / 2 + 20, 200], [x + w / 2 + 40, 200]]);
    expect(width()).toBeCloseTo(before + 40);
    ctl.snap = false;
    const start = ctl.element(id)!.x;
    drag(handle('move'), [[x, 100], [x + 30, 100]]);
    expect(ctl.element(id)!.x).toBeCloseTo(start + 30);
  });
});

describe('SlideCanvas other elements', () => {
  it('opens the data of a chart on a double click', () => {
    const { ctl } = setup();
    act(() => void ctl.insertChart('column', { category: 'Category', series: 'Series' }));
    const { x, y } = ctl.single!;
    drag(frame(), [[x + 50, y + 50]]);
    drag(frame(), [[x + 50, y + 50]]);
    expect(ctl.dialog).toBe('chartData');
  });

  it('crops a picture by its handles, moves the image under the frame, and stops on a press beside it', () => {
    const { ctl } = setup();
    let id = '';
    act(() => {
      id = ctl.insert([newPicture('media://a', { w: 400, h: 200 }, { width: ctl.p.props.width, height: ctl.p.props.height })], { edit: false })[0]!;
      ctl.setCropping(id);
    });
    const { x, y, w, h } = ctl.element(id)!;
    drag(handle('e'), [[x + w, y + h / 2], [x + w - 40, y + h / 2]]);
    expect(ctl.element(id)!.w).toBeCloseTo(w - 40);
    const cut = ctl.element(id)!.crop!;
    expect(cut.r).toBeGreaterThan(0);
    drag(frame(), [[x + 50, y + 50], [x + 30, y + 50]]);
    expect(ctl.element(id)!.crop!.l).toBeGreaterThan(cut.l);
    drag(frame(), [[x + w + 30, y + h + 30]]);
    expect(ctl.cropping).toBeNull();
  });
});

describe('SlideCanvas clipboard', () => {
  it('cuts and pastes the selection through the clipboard event', () => {
    const { ctl, id } = setup();
    const held = new Map<string, string>();
    const clipboardData = { files: [], setData: (type: string, value: string) => held.set(type, value), getData: (type: string) => held.get(type) ?? '' };
    const input = document.querySelector('textarea')!;
    fireEvent.cut(input, { clipboardData });
    expect(ctl.element(id)).toBeUndefined();
    expect(held.get('text/plain')).toBe('Hello');
    fireEvent.paste(input, { clipboardData });
    expect(ctl.single).toMatchObject({ type: 'shape', x: 312, y: 212 });
  });
});
