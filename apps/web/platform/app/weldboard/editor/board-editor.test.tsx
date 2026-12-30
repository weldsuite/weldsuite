import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOp, Board, emptySnapshot, type BoardElement } from '@weldsuite/board-engine';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { en } from '@weldsuite/i18n/locales/en';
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
