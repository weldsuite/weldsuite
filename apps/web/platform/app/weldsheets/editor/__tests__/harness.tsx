/**
 * The spreadsheet editor in jsdom: a canvas that records what is drawn on it,
 * a grid with a size, and a pointer that works in cells instead of pixels.
 */
import { vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EN_LOCALE, NL_LOCALE, type Range } from '@weldsuite/sheets-engine';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ReactNode } from 'react';
import { computeLayout, rangeRect, type Rect } from '../grid/geometry';
import { cellSelection, rangeFrom } from '../model/selection';
import { SheetController, type ControllerOptions } from '../model/sheet-controller';
import { SheetEditor } from '../sheet-editor';

export const GRID = { width: 900, height: 500 };

const observers = new Set<() => void>();

/** Makes the grid as wide as this, as a side panel opening beside it does. */
export function resizeGrid(width: number): void {
  GRID.width = width;
  act(() => {
    for (const report of observers) report();
  });
}

/** What was drawn: every call on the canvas with its arguments and the fill colour at the time. */
export interface Drawn {
  method: string;
  args: unknown[];
  fill: unknown;
  stroke: unknown;
}

export const drawn: Drawn[] = [];

function fakeContext(): CanvasRenderingContext2D {
  const state: Record<string, unknown> = { font: '13px sans-serif', fillStyle: '', strokeStyle: '' };
  return new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text: string) => ({ width: text.length * 7 });
      return (...args: unknown[]) => {
        drawn.push({ method: key, args, fill: target.fillStyle, stroke: target.strokeStyle });
      };
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

/** Texts on the canvas since `from` (0: ever). */
export const drawnTexts = (from = 0) => drawn.slice(from).filter((d) => d.method === 'fillText').map((d) => d.args[0]);

/** Gives jsdom what the editor needs of a page: a layout, a canvas and pointer capture. Call it in `beforeAll`. */
export function installCanvas(): void {
  const size = (name: 'clientWidth' | 'clientHeight' | 'offsetWidth' | 'offsetHeight', side: keyof typeof GRID) =>
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => GRID[side] });
  size('clientWidth', 'width');
  size('offsetWidth', 'width');
  size('clientHeight', 'height');
  size('offsetHeight', 'height');
  window.ResizeObserver = class {
    private readonly report: () => void;
    constructor(callback: ResizeObserverCallback) {
      this.report = () => callback([], this as unknown as ResizeObserver);
    }
    observe() {
      observers.add(this.report);
      this.report();
    }
    unobserve() {
      observers.delete(this.report);
    }
    disconnect() {
      observers.delete(this.report);
    }
  } as unknown as typeof ResizeObserver;
  // jsdom has no pointer events: without this the pointer has no position.
  if (!('PointerEvent' in window)) {
    class FakePointerEvent extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = FakePointerEvent;
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext() as never);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
}

export function newController(options: Partial<ControllerOptions> = {}, language: 'en' | 'nl' = 'en'): SheetController {
  return new SheetController(null, {
    locale: language === 'nl' ? NL_LOCALE : EN_LOCALE,
    formulaLocale: { decimal: language === 'nl' ? ',' : '.' },
    author: { id: 'user_me', name: 'Ada Lovelace' },
    ...options,
  });
}

/** Types rows of values from a cell on. */
export function fillIn(ctl: SheetController, rows: (string | null)[][], row = 0, col = 0): void {
  ctl.setInputs(
    rows.flatMap((cells, r) =>
      cells.flatMap((text, c) => (text === null ? [] : [{ sheetId: ctl.activeSheetId, row: row + r, col: col + c, text }])),
    ),
  );
}

export interface PointerOptions {
  shiftKey?: boolean;
  ctrlKey?: boolean;
}

/** The whole editor around a workbook. */
export function renderEditor(ctl = newController(), props: { comments?: ReactNode; tableLabels?: Record<string, string>; language?: 'en' | 'nl' } = {}) {
  const { language = 'en', ...rest } = props;
  const view = render(
    <I18nProvider initialLanguage={language}>
      <SheetEditor controller={ctl} {...rest} />
    </I18nProvider>,
  );
  const grid = () => screen.getByRole('grid');
  const editor = () => document.querySelector<HTMLTextAreaElement>('textarea[data-sheet-editor]')!;
  const scroller = () => grid().firstElementChild as HTMLElement;
  /** Where a range is on the grid now. */
  const rect = (range: Range): Rect => rangeRect(computeLayout(ctl.sheet, GRID.width, GRID.height, scroller().scrollLeft, scroller().scrollTop), ctl.sheet, range);
  const cell = (row: number, col: number): Rect => rect({ r1: row, c1: col, r2: row, c2: col });
  const middle = (row: number, col: number): [number, number] => {
    const r = cell(row, col);
    return [r.x + r.w / 2, r.y + r.h / 2];
  };
  const at = ([x, y]: [number, number], opts: PointerOptions = {}) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, ...opts });
  const press = (p: [number, number], opts?: PointerOptions) => fireEvent.pointerDown(grid(), at(p, opts));
  const move = (p: [number, number], opts?: PointerOptions) => fireEvent.pointerMove(grid(), at(p, opts));
  const release = (p: [number, number]) => fireEvent.pointerUp(grid(), at(p));
  return {
    ...view,
    ctl,
    grid,
    editor,
    scroller,
    rect,
    cell,
    middle,
    press,
    move,
    release,
    /** Presses, goes over `to` and lets go there. */
    drag: (from: [number, number], to: [number, number], opts?: PointerOptions) => {
      press(from, opts);
      move(to, opts);
      release(to);
    },
    click: (p: [number, number], opts?: PointerOptions) => {
      press(p, opts);
      release(p);
    },
    doubleClick: (p: [number, number]) => {
      press(p);
      release(p);
      fireEvent.doubleClick(grid(), at(p));
    },
    scrollTo: (left: number, top: number) => {
      scroller().scrollLeft = left;
      scroller().scrollTop = top;
      fireEvent.scroll(scroller());
    },
    rightClick: (p: [number, number]) => fireEvent.contextMenu(grid(), at(p)),
    key: (key: string, opts: PointerOptions & { metaKey?: boolean; altKey?: boolean } = {}) => fireEvent.keyDown(editor(), { key, ...opts }),
    type: (text: string) => fireEvent.change(editor(), { target: { value: text } }),
    /** Does something to the workbook and lets the editor draw it. */
    change: (fn: () => void) => act(fn),
    select: (row: number, col: number, toRow = row, toCol = col) =>
      act(() => ctl.select({ ...cellSelection(row, col), ranges: [rangeFrom({ row, col }, { row: toRow, col: toCol })] })),
    text: (row: number, col: number) => ctl.displayText(row, col).text,
  };
}
