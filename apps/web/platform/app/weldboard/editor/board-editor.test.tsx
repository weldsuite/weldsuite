import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOp, Board, emptySnapshot, type BoardElement } from '@weldsuite/board-engine';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { DropdownMenuItem } from '@weldsuite/ui/components/dropdown-menu';
import { I18nProvider } from '@/lib/i18n/provider';
import { BoardEditor, type BoardEditorProps } from './board-editor';
import { BoardController } from './model/board-controller';
import type { LiveContentProps } from './view/live-layer';

const LIST = '{"kind":"crm_list","listId":"lst_1"}';
const te = en.weldboard.editor;

const listOnBoard: BoardElement = { id: 'l', type: 'live', order: 'a0', x: 100, y: 100, w: 400, h: 300, live: { type: 'crmList', source: LIST } };

/** What the board draws live data with: here, only what it was asked to draw. */
const renderLive = vi.fn(({ live, active, onSourceChange }: LiveContentProps) => (
  <div>
    <p>{active ? 'in use' : 'shown'}</p>
    <button type="button" onClick={() => onSourceChange?.(LIST)}>
      {live.source ? 'row' : 'pick'}
    </button>
  </div>
));

function open(elements: BoardElement[], props: Partial<BoardEditorProps> = {}, container?: HTMLElement) {
  const board = Board.fromSnapshot(emptySnapshot());
  if (elements.length) applyOp(board, { type: 'create', elements });
  const c = new BoardController(board, { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });
  render(
    <I18nProvider>
      <BoardEditor
        controller={c}
        name="Plan"
        status="local"
        canRename
        onRename={() => {}}
        loadImage={async () => null}
        uploadImage={async () => null}
        renderLive={renderLive}
        liveTypes={['crmList', 'liveTable']}
        {...props}
      />
    </I18nProvider>,
    { container },
  );
  return c;
}

const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const keysGoToBoard = () => document.activeElement?.tagName === 'TEXTAREA';

/** A drawing context that takes every call (jsdom has none). */
const drawing = () => new Proxy({ measureText: () => ({ width: 10 }) } as Record<string, unknown>, { get: (target, key: string) => (target[key] ??= vi.fn()) });

beforeEach(() => {
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} closePath() {} });
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, drawing());
    return contexts.get(this) as never;
  });
  // The canvas has room, as it has in a browser.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 800));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  renderLive.mockClear();
});

describe('typing on the board', () => {
  it('goes into a sticky note right after it is placed with the toolbar', async () => {
    // The shell's <main> takes focus, and the panel with the note's colours is still closing after the click.
    const shell = document.body.appendChild(document.createElement('main'));
    shell.tabIndex = -1;
    const closing = document.body.appendChild(document.createElement('div'));
    closing.setAttribute('role', 'dialog');
    try {
      const c = open([], {}, shell);
      await frame();
      c.setTool('sticky');
      HTMLCanvasElement.prototype.setPointerCapture = () => {};
      const canvases = document.querySelectorAll('canvas');
      const user = userEvent.setup();
      await user.pointer({ keys: '[MouseLeft]', target: canvases[canvases.length - 1]!, coords: { clientX: 600, clientY: 400 } });
      await frame();
      expect(keysGoToBoard()).toBe(true);
      await user.keyboard('Hello');
      const note = [...c.board.elements.values()].find((el) => el.type === 'sticky');
      expect(note?.text?.text).toBe('Hello');
    } finally {
      closing.remove();
      cleanup();
      shell.remove();
    }
  });
});

describe('live data in the board editor', () => {
  it('is added from the toolbar and opens on the choice of a source', async () => {
    const c = open([]);
    fireEvent.click(screen.getByRole('button', { name: te.tools.live }));
    fireEvent.click(await screen.findByRole('button', { name: en.liveBlocks.types.liveTable }));
    const added = [...c.board.elements.values()].find((el) => el.type === 'live')!;
    expect(added.live).toEqual({ type: 'liveTable', source: '' });
    expect(c.activeLive).toBe(added.id);
    await frame();
    fireEvent.click(screen.getByRole('button', { name: 'pick' }));
    expect(c.board.elements.get(added.id)!.live!.source).toBe(LIST);
  });

  it('is offered only where this person can add some', () => {
    open([], { liveTypes: [] });
    expect(screen.queryByRole('button', { name: te.tools.live })).toBeNull();
  });

  it('is used from its right-click menu, and left by a click on the board', async () => {
    const c = open([listOnBoard]);
    await frame();
    expect(screen.getByText('shown')).toBeTruthy();
    const canvases = document.querySelectorAll('canvas');
    const top = canvases[canvases.length - 1]!;
    fireEvent.contextMenu(top, { clientX: 600, clientY: 400 });
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(te.actions.useLive) }));
    await waitFor(() => expect(screen.getByText('in use')).toBeTruthy());

    // Its keys stay with it: the board neither handles them nor takes the focus.
    const row = screen.getByRole('button', { name: 'row' });
    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'Delete' });
    act(() => c.changed(false));
    expect(c.board.elements.has('l')).toBe(true);
    expect(document.activeElement).toBe(row);

    HTMLCanvasElement.prototype.setPointerCapture = () => {};
    fireEvent.pointerDown(top, { clientX: 900, clientY: 700, button: 0, pointerId: 1 });
    expect(c.activeLive).toBeNull();
    await waitFor(() => expect(screen.getByText('shown')).toBeTruthy());
    expect(keysGoToBoard()).toBe(true);
  });

  it('shows only its place, with nothing to use, where no data can be read', async () => {
    open([listOnBoard], { renderLive: undefined, liveTypes: undefined });
    await frame();
    const canvases = document.querySelectorAll('canvas');
    fireEvent.contextMenu(canvases[canvases.length - 1]!, { clientX: 600, clientY: 400 });
    expect(await screen.findByRole('menuitem', { name: new RegExp(te.actions.copyStyle) })).toBeTruthy();
    expect(renderLive).not.toHaveBeenCalled();
    expect(screen.queryByRole('menuitem', { name: new RegExp(te.actions.useLive) })).toBeNull();
  });
});

describe('text size and alignment in the board editor', () => {
  const box: BoardElement = { id: 's', type: 'shape', order: 'a0', x: 100, y: 100, w: 200, h: 100, shape: 'rectangle', fontSize: 20 };
  const note: BoardElement = { id: 'n', type: 'sticky', order: 'a1', x: 400, y: 100, w: 200, h: 200, autoFit: true };
  const select = async (...ids: string[]) => {
    const c = open([box, note]);
    act(() => c.select(ids));
    await frame();
    return c;
  };
  const sizeField = () => screen.getByRole('combobox', { name: te.style.fontSize }) as HTMLInputElement;

  it('selects the number and lists the sizes, and gives typing back to the board', async () => {
    const c = await select('s');
    expect(sizeField().value).toBe('20');
    fireEvent.mouseDown(sizeField());
    expect(document.activeElement).toBe(sizeField());
    fireEvent.click(await screen.findByRole('option', { name: '32' }));
    expect(c.board.get('s')!.fontSize).toBe(32);
    await frame();
    await waitFor(() => expect(keysGoToBoard()).toBe(true));
  });

  it('keeps what is typed in the field away from the board', async () => {
    const c = await select('s');
    fireEvent.mouseDown(sizeField());
    fireEvent.keyDown(sizeField(), { key: 'Backspace' });
    fireEvent.change(sizeField(), { target: { value: '27' } });
    fireEvent.keyDown(sizeField(), { key: 'Enter' });
    expect(c.board.get('s')).toMatchObject({ fontSize: 27 });
  });

  it('lets a sticky fit its text by itself, or takes a size', async () => {
    const c = await select('n');
    expect(sizeField().value).toBe(te.style.autoSize);
    fireEvent.mouseDown(sizeField());
    fireEvent.click(await screen.findByRole('option', { name: '48' }));
    expect(c.board.get('n')).toMatchObject({ autoFit: false, fontSize: 48 });
    await frame();
    expect(sizeField().value).toBe('48');
    fireEvent.mouseDown(sizeField());
    fireEvent.click(await screen.findByRole('option', { name: te.style.autoSize }));
    expect(c.board.get('n')!.autoFit).toBe(true);
  });

  it('aligns from a row of icons that marks the current one', async () => {
    const c = await select('s');
    fireEvent.keyDown(screen.getByRole('button', { name: te.style.align }), { key: 'Enter' });
    const icons = await screen.findAllByRole('menuitemradio');
    expect(icons.map((icon) => [icon.getAttribute('aria-label'), icon.getAttribute('aria-checked')])).toEqual([
      [te.style.alignLeft, 'false'],
      [te.style.alignCenter, 'true'],
      [te.style.alignRight, 'false'],
    ]);
    fireEvent.click(icons[2]!);
    expect(c.board.get('s')!.textAlign).toBe('right');
  });
});

describe('the menus in the header', () => {
  const width = (px: number) => vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(px);
  const openMenu = (name: string) => fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' });
  /** Reports every element's (mocked) width at once, as the browser does when it starts observing. */
  class Measured {
    constructor(private readonly report: (entries: ResizeObserverEntry[]) => void) {}
    observe() {
      this.report([]);
    }
    unobserve() {}
    disconnect() {}
  }

  it('stand before Facilitate, each with its own items, and leave no ⋯ menu', async () => {
    const c = open([], { fileMenu: <DropdownMenuItem>{te.versions.open}</DropdownMenuItem>, viewMenu: <DropdownMenuItem>{te.comments.title}</DropdownMenuItem> });
    const order = [te.menu.file, te.menu.view, te.menu.help, te.facilitation].map((name) => screen.getByRole('button', { name }));
    for (const [i, button] of order.slice(1).entries()) expect(order[i]!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText(te.actions.more)).toHaveClass('hidden');

    openMenu(te.menu.view);
    const items = [...(await screen.findByRole('menu')).querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent);
    expect(items).toHaveLength(7);
    expect(items.at(-1)).toBe(te.comments.title);
    const grid = screen.getByRole('menuitemcheckbox', { name: te.zoom.grid });
    const before = c.showGrid;
    fireEvent.click(grid);
    expect(c.showGrid).toBe(!before);
  });

  it('File renames the board in place', async () => {
    const onRename = vi.fn();
    open([], { onRename });
    openMenu(te.menu.file);
    fireEvent.click(await screen.findByRole('menuitem', { name: te.menu.rename }));
    const field = await screen.findByRole('textbox', { name: te.rename });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'Plan B' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith('Plan B');
  });

  it('has no File menu without anything to put in it', () => {
    open([], { canRename: false });
    expect(screen.queryByRole('button', { name: te.menu.file })).toBeNull();
    expect(screen.getByRole('button', { name: te.menu.view })).toBeInTheDocument();
  });

  it('go into the ⋯ menu where the header is too narrow for them', async () => {
    width(700);
    vi.stubGlobal('ResizeObserver', Measured);
    open([]);
    expect(screen.queryByRole('button', { name: te.menu.view })).toBeNull();
    const more = screen.getByRole('button', { name: te.actions.more });
    expect(more).not.toHaveClass('hidden');
    openMenu(te.actions.more);
    fireEvent.click(await screen.findByRole('menuitem', { name: te.menu.rename }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(screen.getByRole('textbox', { name: te.rename })).toHaveFocus();
  });
});
