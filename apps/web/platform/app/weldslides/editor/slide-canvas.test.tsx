import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  return { ctl, id: id!, user: userEvent.setup() };
}

const toolbar = () => screen.queryByRole('toolbar', { name: 'Toolbar' });
const pointer = (x: number, y: number) => ({ button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });

describe('SlideCanvas selection toolbar', () => {
  it('floats over the selection, and goes when nothing is selected', () => {
    const { ctl } = setup();
    expect(toolbar()).toBeTruthy();

    // Empty slide, far from the text box.
    const frame = document.querySelector('[data-slot="slide-frame"]')!;
    fireEvent.pointerDown(frame, pointer(900, 500));
    fireEvent.pointerUp(frame, pointer(900, 500));
    expect(ctl.selected).toEqual([]);
    expect(toolbar()).toBeNull();
  });

  it('follows the text being typed in', () => {
    const { ctl, id } = setup();
    act(() => ctl.startEditing(id));
    expect(ctl.editing?.owner).toBe(id);
    // Over the box being typed in; no handles while typing, so no room kept for the rotate one.
    expect(toolbar()).toBeTruthy();
    expect(document.querySelector('[data-handle]')).toBeNull();
  });

  it('is not there in a read-only deck', () => {
    const { ctl } = setup();
    act(() => ctl.setReadOnly(true));
    expect(toolbar()).toBeNull();
  });

  it("lets its menus work over the slide: a press on a menu item doesn't reach the slide", async () => {
    const { ctl, id, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Font' }));
    const georgia = await screen.findByRole('menuitemradio', { name: 'Georgia' });

    // The menu is a portal outside the slide frame, but React bubbles its
    // events through the frame. Pressed where the slide is empty, this used to
    // clear the selection and close the menu before the font applied.
    fireEvent.pointerDown(georgia, pointer(900, 500));
    expect(ctl.selected).toEqual([id]);
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.click(georgia);
    expect(ctl.textStyle().font).toBe('Georgia');
  });

  it('steps aside while a handle is dragged, and comes back after', () => {
    const { ctl, id } = setup();
    const east = document.querySelector('[data-handle="e"]')!;
    const frame = document.querySelector('[data-slot="slide-frame"]')!;

    fireEvent.pointerDown(east, pointer(660, 230));
    expect(toolbar()).toBeTruthy();
    fireEvent.pointerMove(frame, pointer(700, 230));
    expect(ctl.element(id)?.w).toBe(400);
    expect(toolbar()).toBeNull();
    fireEvent.pointerMove(frame, pointer(720, 230));
    expect(toolbar()).toBeNull();

    fireEvent.pointerUp(frame, pointer(720, 230));
    expect(toolbar()).toBeTruthy();
  });
});
