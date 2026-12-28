import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyOp, Board, emptySnapshot, makeSticky, type BoardElement } from '@weldsuite/board-engine';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { BoardController } from '../model/board-controller';
import { Interactions, type PointerInfo } from '../model/interactions';
import { handleKey } from '../model/keyboard';
import { insertLive } from '../model/live';
import { inLiveData, LiveLayer, liveOnScreen, type LiveContentProps } from './live-layer';
import { BoardRenderer } from './renderer';

const LIST = '{"kind":"crm_list","listId":"lst_1"}';

const live = (id: string, order: string, at: Partial<BoardElement> = {}): BoardElement => ({
  id,
  type: 'live',
  order,
  x: 100,
  y: 100,
  w: 400,
  h: 300,
  live: { type: 'crmList', source: LIST },
  ...at,
});

function setup(elements: BoardElement[]) {
  const board = Board.fromSnapshot(emptySnapshot());
  if (elements.length) applyOp(board, { type: 'create', elements });
  const c = new BoardController(board, { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });
  c.setViewport(1000, 800);
  c.setCamera({ x: 0, y: 0, zoom: 1 });
  const ia = new Interactions(c);
  ia.onUseLive = (el) => c.useLive(el.id);
  return { c, ia };
}

const key = (k: string) => ({ key: k, shift: false, alt: false, mod: false, composing: false });
const at = (x: number, y: number): PointerInfo => ({ screen: { x, y }, button: 0, shift: false, alt: false, mod: false, pressure: 0.5, pointerType: 'mouse' });
const frames = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('adding live data', () => {
  it('puts it in the middle of the view, selected, and one undo takes it back', () => {
    const { c } = setup([]);
    const el = insertLive(c, 'crmList')!;
    expect(el.live).toEqual({ type: 'crmList', source: '' });
    expect([el.x + el.w / 2, el.y + el.h / 2]).toEqual([500, 400]);
    expect([...c.selection]).toEqual([el.id]);
    c.undo();
    expect(c.board.size).toBe(0);
  });

  it('adds nothing to a board that may only be viewed', () => {
    const { c } = setup([]);
    c.setReadOnly(true);
    expect(insertLive(c, 'panelChart')).toBeNull();
  });
});

describe('using live data', () => {
  it('starts with a double-click or Enter, for a viewer too, and Escape goes back to the board', () => {
    const { c, ia } = setup([live('l', 'a0')]);
    c.setReadOnly(true);
    ia.doubleClick(at(200, 200));
    expect(c.activeLive).toBe('l');
    handleKey(c, ia, key('Escape'));
    expect(c.activeLive).toBeNull();
    expect([...c.selection]).toEqual(['l']);
    handleKey(c, ia, key('Enter'));
    expect(c.activeLive).toBe('l');
  });

  it('ends when something else is selected, a tool is picked or the element is deleted', () => {
    const { c } = setup([live('l', 'a0'), makeSticky(700, 100, { order: 'a1' }, { id: 's' })]);
    c.useLive('l');
    c.select(['s']);
    expect(c.activeLive).toBeNull();
    c.useLive('l');
    c.setTool('hand');
    expect(c.activeLive).toBeNull();
    c.useLive('l');
    c.remoteOp(applyOp(c.board, { type: 'delete', ids: ['l'] }) && { type: 'delete', ids: ['l'] });
    expect(c.activeLive).toBeNull();
    c.useLive('s');
    expect(c.activeLive).toBeNull();
  });
});

describe('LiveLayer', () => {
  const content = vi.fn(({ live: ref, active, onSourceChange }: LiveContentProps) => (
    <button type="button" onClick={() => onSourceChange?.('{"kind":"crm_list","listId":"lst_2"}')}>
      {active ? 'using' : 'showing'} {ref.type}
    </button>
  ));

  function show(elements: BoardElement[]) {
    const s = setup(elements);
    const onLeave = vi.fn();
    const layer = () => <LiveLayer controller={s.c} interactions={s.ia} render={content} onLeave={onLeave} />;
    const view = render(layer());
    return { ...s, onLeave, redraw: () => view.rerender(layer()) };
  }
  const node = (text: string) => screen.getByText(text).parentElement!;

  it('lies exactly over the element, follows the camera, and is not drawn again for it', async () => {
    const { c } = show([live('l', 'a0', { rotation: 1 })]);
    const el = node('showing crmList');
    expect(el.style.width).toBe('400px');
    expect(el.style.transform).toContain('translate(100px, 100px) scale(1)');
    expect(el.style.transform).toContain('rotate(1rad)');
    const draws = content.mock.calls.length;
    c.setCamera({ x: 50, y: 0, zoom: 2 });
    await frames();
    expect(el.style.transform).toContain('translate(100px, 200px) scale(2)');
    expect(content.mock.calls.length).toBe(draws);
  });

  it('loads only what is in view and large enough to read', async () => {
    const { c } = show([live('l', 'a0')]);
    c.setCamera({ x: 5000, y: 0, zoom: 1 });
    await frames();
    expect(screen.queryByText('showing crmList')).toBeNull();
    c.setCamera({ x: 0, y: 0, zoom: 0.1 });
    await frames();
    expect(screen.queryByText('showing crmList')).toBeNull();
    c.setCamera({ x: 0, y: 0, zoom: 1 });
    await frames();
    expect(screen.getByText('showing crmList')).toBeTruthy();
  });

  it('is part of the board until it is used, then takes the keyboard until Escape', () => {
    const { c, redraw, onLeave } = show([live('l', 'a0')]);
    expect(node('showing crmList').hasAttribute('inert')).toBe(true);
    c.useLive('l');
    redraw();
    const el = node('using crmList');
    expect(el.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(el);
    expect(inLiveData(screen.getByText('using crmList'))).toBe(true);
    fireEvent.keyDown(screen.getByText('using crmList'), { key: 'Escape' });
    expect(c.activeLive).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('stores only the reference that was picked, and nothing from a viewer', () => {
    const { c, redraw } = show([live('l', 'a0')]);
    fireEvent.click(screen.getByText('showing crmList'));
    expect(c.board.get('l')!.live).toEqual({ type: 'crmList', source: '{"kind":"crm_list","listId":"lst_2"}' });
    c.setReadOnly(true);
    redraw();
    expect(content.mock.calls.at(-1)![0].onSourceChange).toBeUndefined();
  });
});

describe('what lies over live data', () => {
  it('is drawn over it, cut to its box, and only what is stacked above', () => {
    vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} closePath() {} });
    const { c } = setup([
      makeSticky(120, 120, { order: 'a0', text: undefined }, { id: 'below', text: 'below' }),
      live('l', 'a1'),
      makeSticky(150, 150, { order: 'a2' }, { id: 'above', text: 'above' }),
      makeSticky(5000, 5000, { order: 'a3' }, { id: 'far', text: 'far' }),
    ]);
    const renderer = new BoardRenderer(c, { loadImage: async () => null, requestRedraw: () => {} });
    const texts: string[] = [];
    const cleared: number[][] = [];
    const noop = () => {};
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, name) => {
        if (name === 'fillText') return (text: string) => texts.push(text);
        if (name === 'clearRect') return (...r: number[]) => cleared.push(r);
        return target[name as string] ?? noop;
      },
    }) as unknown as CanvasRenderingContext2D;
    renderer.drawOverLive(ctx, new Set(liveOnScreen(c).map((el) => el.id)));
    expect(texts).toEqual(['above']);
    expect(cleared).toEqual([[100, 100, 400, 300]]);
  });
});
