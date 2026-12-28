import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { newTextBox, plainContent } from './model/shapes';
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
