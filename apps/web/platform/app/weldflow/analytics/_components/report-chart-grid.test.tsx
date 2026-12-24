import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CHART_DRAG_HANDLE, ReportChartGrid } from './report-chart-grid';
import type { ChartBox } from '../lib/chart-layout';

/** 1184px wide: a column and its gap are 100px, so a half is 584px and starts at 0 or 600. */
const WIDTH = 1184;
const HALVES: ChartBox[] = [
  { id: 'a', x: 0, y: 0, w: 6, h: 6 },
  { id: 'b', x: 6, y: 0, w: 6, h: 6 },
  { id: 'c', x: 0, y: 6, w: 6, h: 6 },
  { id: 'd', x: 6, y: 6, w: 6, h: 6 },
];

// jsdom has no pointer events: a mouse event with what the grid reads of one.
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly isPrimary: boolean;
  constructor(type: string, { pointerId = 1, isPrimary = true, ...init }: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = pointerId;
    this.isPrimary = isPrimary;
  }
}

const captured = vi.fn();
const scrolled = vi.fn();
let reduced = false;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  captured.mockClear();
  scrolled.mockClear();
  reduced = false;
  vi.stubGlobal('PointerEvent', TestPointerEvent);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: reduced }) as MediaQueryList);
  Object.assign(HTMLElement.prototype, { setPointerCapture: captured, scrollBy: scrolled });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const onChange = vi.fn();

function Report({ editing }: Readonly<{ editing: boolean }>) {
  const [boxes, setBoxes] = useState(HALVES);
  return (
    <ReportChartGrid
      boxes={boxes}
      editing={editing}
      onChange={(next) => {
        onChange(next);
        setBoxes(next);
      }}
      renderChart={(id) => (
        <div>
          <header className={CHART_DRAG_HANDLE}>
            {id}
            <button type="button" data-slot="card-action">{`menu ${id}`}</button>
          </header>
          <p>{`graph ${id}`}</p>
        </div>
      )}
    />
  );
}

function open(editing = true) {
  onChange.mockClear();
  return render(<Report editing={editing} />);
}

const place = (id: string) => document.querySelector<HTMLElement>(`[data-report-chart="${id}"]`)!;
const card = (id: string) => place(id).firstElementChild as HTMLElement;
const corner = (id: string) => place(id).querySelector<HTMLElement>('[data-resize]')!;
const press = (target: HTMLElement, clientX: number, clientY: number, init: PointerEventInit = {}) =>
  fireEvent.pointerDown(target, { clientX, clientY, ...init });
const move = (clientX: number, clientY: number) => fireEvent.pointerMove(window, { clientX, clientY });
const drop = () => fireEvent.pointerUp(window);
const settle = () => act(() => void vi.advanceTimersByTime(1000));
const layout = () => (onChange.mock.lastCall?.[0] as ChartBox[]).map(({ id, x, y, w, h }) => `${id} ${x},${y} ${w}x${h}`);

describe('ReportChartGrid', () => {
  it('draws every chart in its place', () => {
    open(false);
    expect(['a', 'b', 'c', 'd'].map((id) => place(id).style.getPropertyValue('--chart-columns'))).toEqual(['6', '6', '6', '6']);
    expect(place('a').style.height).toBe('404px');
    expect(screen.getByText('graph d')).toBeInTheDocument();
  });

  it('cannot be changed outside edit mode', () => {
    open(false);
    expect(corner('a')).toBeNull();
    press(screen.getByText('a'), 100, 10);
    move(700, 10);
    drop();
    expect(onChange).not.toHaveBeenCalled();
  });

  describe('moving', () => {
    it('keeps the chart under the pointer and makes room for it', () => {
      open();
      press(screen.getByText('a'), 100, 10);
      move(650, 20);
      expect(layout()).toEqual(['b 0,0 6x6', 'a 6,0 6x6', 'c 0,6 6x6', 'd 6,6 6x6']);
      expect(captured).toHaveBeenCalledWith(1);
      // It is drawn 550px from where it was pressed; its place in the page is now 600px along.
      expect(card('a').style.transform).toBe('translate(-50px, 10px)');
      expect(card('a').style.zIndex).toBe('10');
      expect(card('a').className).toContain('outline-primary');
      expect(card('b').className).not.toContain('outline-primary');
    });

    it('glides into its place when it is let go', () => {
      open();
      press(screen.getByText('a'), 100, 10);
      move(650, 20);
      drop();
      expect(card('a').style.transform).toBe('translate(-50px, 10px)');
      expect(card('a').className).not.toContain('outline-primary');
      settle();
      expect(card('a').style.cssText).toBe('');
      expect(card('b').style.cssText).toBe('');
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('goes there at once for someone who wants less motion', () => {
      reduced = true;
      open();
      press(screen.getByText('a'), 100, 10);
      move(650, 20);
      expect(card('b').style.transform).toBe('');
      drop();
      expect(card('a').style.transform).toBe('');
    });

    it('fades a chart in that goes to another row', () => {
      open();
      press(screen.getByText('a'), 100, 10);
      move(700, 440);
      expect(layout()).toEqual(['b 0,0 6x6', 'c 6,0 6x6', 'd 0,6 6x6', 'a 6,6 6x6']);
      expect(card('c').style.opacity).toBe('0');
      settle();
      expect(card('c').style.opacity).toBe('');
      drop();
    });

    it('puts everything back on Escape', () => {
      open();
      press(screen.getByText('a'), 100, 10);
      move(650, 20);
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(onChange).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(layout()).toEqual(['a 0,0 6x6', 'b 6,0 6x6', 'c 0,6 6x6', 'd 6,6 6x6']);
      move(900, 20);
      expect(onChange).toHaveBeenCalledTimes(2);
      settle();
      expect(card('a').style.cssText).toBe('');
    });

    it('takes no notice of a press that hardly moves, the menu, the graph or another button', () => {
      open();
      press(screen.getByText('a'), 100, 10);
      move(102, 11);
      drop();
      for (const [target, init] of [
        ['menu a', {}],
        ['graph a', {}],
        ['a', { button: 2 }],
        ['a', { isPrimary: false }],
      ] as const) {
        press(screen.getByText(target), 100, 10, init);
        move(650, 20);
        drop();
      }
      expect(onChange).not.toHaveBeenCalled();
      expect(captured).not.toHaveBeenCalled();
    });

    it('scrolls the page when the chart is held at its top or bottom', () => {
      const { container } = open();
      container.style.overflowY = 'auto';
      vi.spyOn(container, 'scrollHeight', 'get').mockReturnValue(2000);
      vi.spyOn(container, 'clientHeight', 'get').mockReturnValue(800);
      vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 800 } as DOMRect);
      const frames = () => act(() => void vi.advanceTimersByTime(20));
      press(screen.getByText('a'), 100, 100);
      move(100, 400);
      frames();
      expect(scrolled).not.toHaveBeenCalled();
      move(100, 780);
      frames();
      expect(scrolled).toHaveBeenLastCalledWith(0, 10);
      move(100, 20);
      frames();
      expect(scrolled).toHaveBeenLastCalledWith(0, -10);
      drop();
      scrolled.mockClear();
      frames();
      expect(scrolled).not.toHaveBeenCalled();
    });
  });

  describe('resizing', () => {
    it('gives the chart the size of the pointer, and the one beside it the rest', () => {
      open();
      press(corner('a'), 584, 404);
      move(684, 404);
      expect(card('a').style.width).toBe('684px');
      expect(card('b').style.width).toBe('484px');
      expect(layout()).toEqual(['a 0,0 8x6', 'b 8,0 4x6', 'c 0,6 6x6', 'd 6,6 6x6']);
      drop();
      settle();
      expect(card('a').style.cssText).toBe('');
      expect(place('a').style.getPropertyValue('--chart-columns')).toBe('8');
    });

    it('grows the last chart of a row to the left', () => {
      open();
      expect(corner('a').dataset.resize).toBe('right');
      expect(corner('b').dataset.resize).toBe('left');
      press(corner('b'), 600, 404);
      move(400, 404);
      expect(layout()).toEqual(['a 0,0 4x6', 'b 4,0 8x6', 'c 0,6 6x6', 'd 6,6 6x6']);
      drop();
    });

    it('makes the whole row higher', () => {
      open();
      press(corner('a'), 584, 404);
      move(584, 544);
      expect(card('b').style.height).toBe('');
      expect(layout()).toEqual(['a 0,0 6x8', 'b 6,0 6x8', 'c 0,8 6x6', 'd 6,8 6x6']);
      expect(place('b').style.height).toBe('544px');
      drop();
    });

    it('goes back to its size when the press is cancelled', () => {
      open();
      press(corner('a'), 584, 404);
      move(784, 404);
      fireEvent.pointerCancel(window);
      expect(layout()).toEqual(['a 0,0 6x6', 'b 6,0 6x6', 'c 0,6 6x6', 'd 6,6 6x6']);
    });
  });

  it('stops everything when edit mode ends or the page is left', () => {
    const { rerender, unmount } = open();
    press(corner('a'), 584, 404);
    move(684, 404);
    drop();
    rerender(<Report editing={false} />);
    expect(card('a').style.cssText).toBe('');
    rerender(<Report editing />);
    press(screen.getByText('a'), 100, 10);
    unmount();
    onChange.mockClear();
    move(700, 10);
    expect(onChange).not.toHaveBeenCalled();
  });
});
