import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { newLine, newPicture, newShape, newTableFrame, newTextBox, plainContent } from './model/shapes';
import { SlidesController } from './model/slides-controller';
import type { Box } from './model/geometry';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import { SELECTION_TOOLBAR, SelectionToolbar } from './toolbar';

/** Every character is 6 points wide: no canvas in the test environment. */
const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

const SLIDE = { width: 960, height: 540 };
const BOX: Box = { x: 300, y: 200, w: 360, h: 60 };
/** A text box with something in it to format. */
const textBox = () => ({ ...newTextBox(BOX), text: plainContent('Hello') });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

function withSelected(...els: Parameters<SlidesController['insert']>[0]) {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
  ctl.insert(els, { edit: false });
  return ctl;
}

function renderToolbar(ctl: SlidesController, box: Box = BOX, handles = true) {
  return render(<SelectionToolbar controller={ctl} box={box} scale={1} handles={handles} />);
}

const groups = () => screen.queryAllByRole('group').map((g) => g.getAttribute('aria-label'));

async function choose(user: ReturnType<typeof userEvent.setup>, menu: string, item: string) {
  await user.click(screen.getByRole('button', { name: menu }));
  await user.click(await screen.findByText(item, { selector: '[role^="menuitem"] *, [role^="menuitem"]' }));
}

describe('SelectionToolbar', () => {
  it('shows the text, paragraph and shape tools for a text box, and opens Format options', async () => {
    const user = userEvent.setup();
    const ctl = withSelected(textBox());
    renderToolbar(ctl);

    const bar = screen.getByRole('toolbar', { name: 'Toolbar' });
    expect(bar.dataset.slot).toBe(SELECTION_TOOLBAR);
    expect(groups()).toEqual(['Text', 'Paragraph', 'Shape']);
    expect(within(bar).getAllByRole('separator')).toHaveLength(3);

    // The format panel is open to begin with: the button closes it and opens it again.
    const format = screen.getByRole('button', { name: 'Format options' });
    expect(format.getAttribute('aria-pressed')).toBe('true');
    await user.click(format);
    expect(ctl.panel).toBeNull();
    expect(format.getAttribute('aria-pressed')).toBe('false');
    await user.click(format);
    expect(ctl.panel).toBe('format');
  });

  it('shows only the tools that apply', () => {
    const { unmount } = renderToolbar(withSelected(newTableFrame(2, 2, SLIDE)));
    expect(groups()).toEqual(['Text', 'Paragraph']);
    unmount();

    const line = renderToolbar(withSelected(newLine('arrow', { x: 100, y: 100, w: 200, h: 0 })));
    expect(groups()).toEqual(['Shape']);
    line.unmount();

    renderToolbar(withSelected(newPicture('drive:1', { w: 400, h: 300 }, SLIDE)));
    expect(groups()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Format options' })).toBeTruthy();
  });

  it('formats the selected text', async () => {
    const user = userEvent.setup();
    const ctl = withSelected(textBox());
    renderToolbar(ctl);

    await choose(user, 'Font', 'Georgia');
    expect(ctl.textStyle().font).toBe('Georgia');
    await choose(user, 'Font size', '24');
    expect(ctl.textStyle().size).toBe(24);

    await user.click(screen.getByRole('button', { name: 'Bold' }));
    await user.click(screen.getByRole('button', { name: 'Italic' }));
    await user.click(screen.getByRole('button', { name: 'Underline' }));
    expect(ctl.textStyle()).toMatchObject({ bold: true, italic: true, underline: true });

    await user.click(screen.getByRole('button', { name: 'Text colour' }));
    const swatch = (await screen.findAllByRole('button', { name: /^#/ }))[0]!;
    await user.click(swatch);
    expect(ctl.textStyle().color?.toLowerCase()).toBe(swatch.getAttribute('aria-label')!.toLowerCase());
  });

  it('aligns, lists, indents and links paragraphs', async () => {
    const user = userEvent.setup();
    const ctl = withSelected(textBox());
    const bullets = vi.spyOn(ctl, 'setBullets');
    const level = vi.spyOn(ctl, 'changeLevel');
    renderToolbar(ctl);

    for (const [label, align, icon] of [['Align centre', 'center', 'center'], ['Align right', 'right', 'end'], ['Justify', 'justify', 'justify'], ['Align left', 'left', 'start']] as const) {
      await choose(user, 'Align', label);
      expect((ctl.paraProps() as { align?: string }).align ?? 'left').toBe(align);
      expect(screen.getByRole('button', { name: 'Align' }).querySelector('svg')?.getAttribute('class')).toContain(`lucide-text-align-${icon}`);
    }

    await user.click(screen.getByRole('button', { name: 'Bulleted list' }));
    expect(bullets).toHaveBeenLastCalledWith('bullet');
    await user.click(screen.getByRole('button', { name: 'Numbered list' }));
    expect(bullets).toHaveBeenLastCalledWith('numbered');
    await user.click(screen.getByRole('button', { name: 'Increase indent' }));
    expect(level).toHaveBeenLastCalledWith(1);
    await user.click(screen.getByRole('button', { name: 'Decrease indent' }));
    expect(level).toHaveBeenLastCalledWith(-1);
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(ctl.dialog).toBe('link');
  });

  it("sets a shape's fill, line colour and line weight", async () => {
    const user = userEvent.setup();
    const ctl = withSelected(newShape('rect', { x: 100, y: 100, w: 200, h: 100 }));
    renderToolbar(ctl);

    await user.click(screen.getByRole('button', { name: 'Fill colour' }));
    const fill = (await screen.findAllByRole('button', { name: /^#/ }))[1]!;
    await user.click(fill);
    expect(ctl.single?.fill).toEqual({ type: 'solid', color: { rgb: fill.getAttribute('aria-label')!.slice(1).toUpperCase() } });
    await user.click(screen.getByRole('button', { name: 'Fill colour' }));
    await user.click(await screen.findByRole('button', { name: 'No fill' }));
    expect(ctl.single?.fill).toEqual({ type: 'none' });

    await user.click(screen.getByRole('button', { name: 'Line colour' }));
    const stroke = (await screen.findAllByRole('button', { name: /^#/ }))[2]!;
    await user.click(stroke);
    expect(ctl.single?.line?.fill).toEqual({ type: 'solid', color: { rgb: stroke.getAttribute('aria-label')!.slice(1).toUpperCase() } });

    await choose(user, 'Line weight', '3 pt');
    expect(ctl.single?.line?.width).toBe(3);

    await user.click(screen.getByRole('button', { name: 'Line colour' }));
    await user.click(await screen.findByRole('button', { name: 'No line' }));
    expect(ctl.single?.line?.fill).toEqual({ type: 'none' });
  });
});

describe('SelectionToolbar placement', () => {
  const restore: (() => void)[] = [];
  afterEach(() => {
    restore.splice(0).forEach((undo) => undo());
  });

  /** jsdom lays nothing out: give the toolbar a size and the frame and scroller their rectangles. */
  function stubLayout(view: DOMRect) {
    const proto = HTMLElement.prototype;
    const define = (name: 'offsetParent' | 'offsetWidth' | 'offsetHeight', get: (this: HTMLElement) => unknown) => {
      const before = Object.getOwnPropertyDescriptor(proto, name);
      Object.defineProperty(proto, name, { configurable: true, get });
      restore.push(() => before && Object.defineProperty(proto, name, before));
    };
    define('offsetParent', function () {
      return this.parentElement;
    });
    define('offsetWidth', function () {
      return this.dataset.slot === SELECTION_TOOLBAR ? 300 : 0;
    });
    define('offsetHeight', function () {
      return this.dataset.slot === SELECTION_TOOLBAR ? 40 : 0;
    });
    const rect = vi.spyOn(proto, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.slot === 'slide-scroller') return view;
      return new DOMRect(0, 0, 960, 540);
    });
    restore.push(() => rect.mockRestore());
  }

  function renderInFrame(ctl: SlidesController, box: Box, handles: boolean) {
    const ui = (b: Box) => (
      <div data-slot="slide-scroller">
        <div data-slot="slide-frame">
          <SelectionToolbar controller={ctl} box={b} scale={1} handles={handles} />
        </div>
      </div>
    );
    const result = render(ui(box));
    return { ...result, bar: screen.getByRole('toolbar'), move: (b: Box) => result.rerender(ui(b)) };
  }

  it('sits centred above the selection, clear of the rotate handle', () => {
    stubLayout(new DOMRect(0, 0, 960, 540));
    const { bar } = renderInFrame(withSelected(textBox()), BOX, true);
    // Centred on 480; 200 - 38 (rotate handle) - 40 (its height).
    expect(bar.style.transform).toBe('translate(330px, 122px)');
  });

  it('goes below the selection when there is no room above, and stays inside the visible area', () => {
    const view = new DOMRect(0, 0, 960, 540);
    stubLayout(view);
    const ctl = withSelected(textBox());
    const { bar, move } = renderInFrame(ctl, { x: 0, y: 20, w: 100, h: 40 }, false);
    // Below: 20 + 40 + 8; kept the gap away from the left edge.
    expect(bar.style.transform).toBe('translate(8px, 68px)');

    move({ x: 900, y: 200, w: 60, h: 40 });
    // Kept the gap away from the right edge: 960 - 8 - 300.
    expect(bar.style.transform).toBe('translate(652px, 152px)');

    // A short slide area with no room below either: as low as it fits, 100 - 8 - 40.
    view.height = 100;
    move({ x: 300, y: 20, w: 100, h: 40 });
    expect(bar.style.transform).toBe('translate(200px, 52px)');
  });

  it('follows the slide area when it scrolls', () => {
    const view = new DOMRect(0, 0, 960, 540);
    stubLayout(view);
    const { bar } = renderInFrame(withSelected(textBox()), BOX, false);
    expect(bar.style.transform).toBe('translate(330px, 152px)');

    // Scrolled down by 150: the selection's top is now above the visible area.
    view.y = 150;
    act(() => {
      bar.closest('[data-slot="slide-scroller"]')!.dispatchEvent(new Event('scroll'));
    });
    expect(bar.style.transform).toBe('translate(330px, 268px)');
  });
});

describe('SelectionToolbar keyboard', () => {
  it('is one tab stop, moved through with the arrow keys, Home and End', () => {
    renderToolbar(withSelected(newShape('rect', { x: 100, y: 100, w: 200, h: 100 })));
    const bar = screen.getByRole('toolbar');
    const buttons = within(bar).getAllByRole('button');
    expect(buttons.map((b) => b.tabIndex)).toEqual(buttons.map((_, i) => (i === 0 ? 0 : -1)));

    buttons[0]!.focus();
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons[1]!.tabIndex).toBe(0);
    expect(buttons[0]!.tabIndex).toBe(-1);

    fireEvent.keyDown(bar, { key: 'End' });
    expect(document.activeElement).toBe(buttons.at(-1));
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(buttons.at(-1));
    fireEvent.keyDown(bar, { key: 'Home' });
    expect(document.activeElement).toBe(buttons[0]);

    // Other keys are left alone.
    const other = fireEvent.keyDown(bar, { key: 'a' });
    expect(other).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('runs the other way in a right-to-left layout', () => {
    renderToolbar(withSelected(newShape('rect', { x: 100, y: 100, w: 200, h: 100 })));
    const bar = screen.getByRole('toolbar');
    bar.style.direction = 'rtl';
    const buttons = within(bar).getAllByRole('button');
    buttons[1]!.focus();
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(buttons[1]);
  });

  it('leaves it to the browser where focusgroup is supported', () => {
    Object.defineProperty(HTMLElement.prototype, 'focusGroup', { configurable: true, value: '' });
    try {
      renderToolbar(withSelected(newShape('rect', { x: 100, y: 100, w: 200, h: 100 })));
      const bar = screen.getByRole('toolbar');
      expect(bar.getAttribute('focusgroup')).toBe('toolbar wrap');
      expect(within(bar).getAllByRole('button').every((b) => b.tabIndex === 0)).toBe(true);
    } finally {
      delete (HTMLElement.prototype as { focusGroup?: unknown }).focusGroup;
    }
  });
});
