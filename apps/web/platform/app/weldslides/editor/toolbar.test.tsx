import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { newPicture, newShape, newTextBox, plainContent } from './model/shapes';
import { SlidesController } from './model/slides-controller';
import { EditorEnvContext, type EditorEnv } from './editor-env';
import type { Box } from './model/geometry';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import { Toolbar } from './toolbar';

/** Every character is 6 points wide: no canvas in the test environment. */
const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

const SLIDE = { width: 960, height: 540 };
const BOX: Box = { x: 300, y: 200, w: 360, h: 60 };
/** A text box with something in it to format. */
const textBox = () => ({ ...newTextBox(BOX), text: plainContent('Hello') });
const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function deck() {
  return new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
}

function withSelected(...els: Parameters<SlidesController['insert']>[0]) {
  const ctl = deck();
  ctl.insert(els, { edit: false });
  return ctl;
}

function renderToolbar(ctl: SlidesController) {
  return render(
    <EditorEnvContext.Provider value={env}>
      <Toolbar controller={ctl} actions={{ pickPicture: vi.fn() }} />
    </EditorEnvContext.Provider>,
  );
}

const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

async function choose(user: ReturnType<typeof userEvent.setup>, menu: string, item: string) {
  await user.click(screen.getByRole('button', { name: menu }));
  await user.click(await screen.findByText(item, { selector: '[role^="menuitem"] *, [role^="menuitem"]' }));
}

describe('Toolbar', () => {
  it('is the tools row under the header', () => {
    renderToolbar(deck());
    const bar = screen.getByRole('toolbar', { name: 'Toolbar' });
    expect(bar.dataset.slot).toBe('slides-toolbar');
    // The menus are in the header, not here.
    expect(screen.queryByRole('menubar')).toBeNull();
  });

  it('is always there, with what does not apply to the selection greyed out', () => {
    // Nothing selected: inserting works, formatting doesn't.
    renderToolbar(deck());
    expect(disabled('Text box')).toBe(false);
    expect(disabled('Bold')).toBe(true);
    expect(disabled('Fill colour')).toBe(true);
    cleanup();

    // A picture: neither text nor shape formatting.
    renderToolbar(withSelected(newPicture('drive:1', { w: 400, h: 300 }, SLIDE)));
    expect(disabled('Bold')).toBe(true);
    expect(disabled('Fill colour')).toBe(true);
    cleanup();

    // A shape takes text and shape formatting.
    renderToolbar(withSelected(newShape('rect', { x: 100, y: 100, w: 200, h: 100 })));
    expect(disabled('Bold')).toBe(false);
    expect(disabled('Fill colour')).toBe(false);
  });

  it('greys out everything that edits in a read-only deck', () => {
    const ctl = withSelected(textBox());
    ctl.setReadOnly(true);
    renderToolbar(ctl);
    for (const name of ['Undo', 'Text box', 'Bold', 'Fill colour']) expect(disabled(name)).toBe(true);
    // Zooming is still there: it changes nothing in the deck.
    expect(disabled('Zoom in')).toBe(false);
  });

  it('inserts a text box and opens Format options', async () => {
    const user = userEvent.setup();
    const ctl = deck();
    renderToolbar(ctl);

    await user.click(screen.getByRole('button', { name: 'Text box' }));
    expect(ctl.editing).toBeTruthy();
    expect(ctl.selectedElements()).toHaveLength(1);

    const format = screen.getByRole('button', { name: 'Format options' });
    const open = ctl.panel === 'format';
    await user.click(format);
    expect(ctl.panel === 'format').toBe(!open);
  });

  it('zooms with − and + from the fitted size, and goes back to fit', async () => {
    const user = userEvent.setup();
    const ctl = deck();
    ctl.fitScale = 0.62;
    renderToolbar(ctl);
    const zoom = screen.getByRole('group', { name: 'Zoom' });
    expect(within(zoom).getByRole('button', { name: 'Fit to window' }).textContent).toBe('Fit');

    await user.click(within(zoom).getByRole('button', { name: 'Zoom in' }));
    expect(ctl.zoom).toBe(0.75);
    expect(within(zoom).getByRole('button', { name: 'Fit to window' }).textContent).toBe('75%');
    await user.click(within(zoom).getByRole('button', { name: 'Zoom out' }));
    await user.click(within(zoom).getByRole('button', { name: 'Zoom out' }));
    expect(ctl.zoom).toBe(0.25);
    expect(disabled('Zoom out')).toBe(true);

    await user.click(within(zoom).getByRole('button', { name: 'Fit to window' }));
    expect(ctl.zoom).toBe('fit');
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

describe('Toolbar keyboard', () => {
  const enabledButtons = (bar: HTMLElement) => within(bar).getAllByRole('button').filter((b) => !(b as HTMLButtonElement).disabled);

  it('is one tab stop on its first enabled button, moved through with the arrow keys, Home and End', () => {
    renderToolbar(deck());
    const bar = screen.getByRole('toolbar');
    const all = within(bar).getAllByRole('button');
    const buttons = enabledButtons(bar);
    // Undo is greyed out on a fresh deck: the tab stop skips it.
    expect(disabled('Undo')).toBe(true);
    expect(all.filter((b) => b.tabIndex === 0)).toEqual([buttons[0]]);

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
    const buttons = enabledButtons(bar);
    buttons[1]!.focus();
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(buttons[1]);
  });

  it('leaves it to the browser where focusgroup is supported', () => {
    Object.defineProperty(HTMLElement.prototype, 'focusGroup', { configurable: true, value: '' });
    try {
      renderToolbar(deck());
      const bar = screen.getByRole('toolbar');
      expect(bar.getAttribute('focusgroup')).toBe('toolbar wrap');
      expect(within(bar).getAllByRole('button').every((b) => b.tabIndex === 0)).toBe(true);
    } finally {
      delete (HTMLElement.prototype as { focusGroup?: unknown }).focusGroup;
    }
  });
});
