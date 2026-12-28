import { memo, useCallback, useEffect, useLayoutEffect, useReducer, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { BoardElement, LiveRef } from '@weldsuite/board-engine';
import type { BoardController } from '../model/board-controller';
import type { Interactions } from '../model/interactions';

export interface LiveContentProps {
  live: LiveRef;
  /** The person is using it: its links and buttons work, and its source can be chosen. */
  active: boolean;
  /** Saves a chosen source; absent where the person may not change the board. */
  onSourceChange?: (source: string) => void;
}

export type RenderLive = (props: LiveContentProps) => ReactNode;

/** Below this many pixels on screen nothing in it can be read: its place alone is drawn, and nothing is loaded. */
const MIN_SCREEN_WIDTH = 80;
const MIN_SCREEN_HEIGHT = 40;

/** The live elements worth showing now, in paint order: in view, and large enough to read. */
export function liveOnScreen(c: BoardController): BoardElement[] {
  const { zoom } = c.camera;
  const view = c.visible();
  return c.board.paintOrder().filter((el) => {
    if (el.type !== 'live') return false;
    // Never taken away from under the person using it.
    if (el.id === c.activeLive) return true;
    const box = c.boundsOf(el);
    const inView = box.x < view.x + view.w && box.x + box.w > view.x && box.y < view.y + view.h && box.y + box.h > view.y;
    return inView && (el.w * zoom >= MIN_SCREEN_WIDTH && el.h * zoom >= MIN_SCREEN_HEIGHT);
  });
}

const ATTRIBUTE = 'data-board-live';

/** Whether an element of the page is inside live data on a board. */
export function inLiveData(el: Element | null): boolean {
  return !!el?.closest?.(`[${ATTRIBUTE}]`);
}

/** Puts a live element's HTML exactly where the canvas has the element: same place, scale and turn. */
function place(node: HTMLElement, el: BoardElement, c: BoardController): void {
  const { x, y, zoom } = c.camera;
  // On whole pixels of the screen: between two, text blurs and rows show through the seam over a table's header.
  const dpr = window.devicePixelRatio || 1;
  const snap = (px: number) => Math.round(px * dpr) / dpr;
  const turn = el.rotation ? ` translate(${el.w / 2}px, ${el.h / 2}px) rotate(${el.rotation}rad) translate(${-el.w / 2}px, ${-el.h / 2}px)` : '';
  node.style.width = `${el.w}px`;
  node.style.height = `${el.h}px`;
  node.style.transform = `translate(${snap((el.x - x) * zoom)}px, ${snap((el.y - y) * zoom)}px) scale(${zoom})${turn}`;
}

interface LiveLayerProps {
  controller: BoardController;
  interactions: Interactions;
  render: RenderLive;
  /** Element ids drawn faded, as on the canvas. */
  faded?: ReadonlySet<string>;
  /** The person is done with live data: focus goes back to the board. */
  onLeave: () => void;
}

/**
 * The board's live data: lists, charts and tables as HTML over the content
 * canvas. They follow the camera outside React, on the same frame as the
 * canvas. Like everything on the board they are moved, resized and selected
 * through the overlay above them; only the one being used (`activeLive`) is
 * lifted over the overlay and takes the pointer and the keyboard itself.
 */
export function LiveLayer({ controller: c, interactions: ia, render, faded, onLeave }: Readonly<LiveLayerProps>) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const shown = useRef('');
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  const placeAll = useCallback(() => {
    for (const [id, node] of nodes.current) {
      const el = c.board.get(id);
      if (el) place(node, el, c);
    }
  }, [c]);

  // Panning and zooming do not reach React: it hears only when something comes into view or leaves it.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      placeAll();
      const next = liveOnScreen(c).map((el) => el.id).join(',');
      if (next !== shown.current) redraw();
    };
    const off = c.onRender(() => {
      frame ||= requestAnimationFrame(update);
    });
    return () => {
      off();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [c, placeAll]);

  useLayoutEffect(placeAll);

  const elements = liveOnScreen(c);
  useEffect(() => {
    shown.current = elements.map((el) => el.id).join(',');
  });

  const register = useCallback((id: string, node: HTMLElement | null) => {
    if (node) nodes.current.set(id, node);
    else nodes.current.delete(id);
  }, []);

  // No element of its own around them: a stacking context here would keep the active one under the overlay.
  return elements.map((el) => (
    <LiveElement
      key={el.id}
      id={el.id}
      live={el.live}
      opacity={(el.opacity ?? 1) * (faded?.has(el.id) ? 0.3 : 1)}
      active={c.activeLive === el.id}
      canEdit={!c.readOnly && !el.locked}
      controller={c}
      interactions={ia}
      render={render}
      register={register}
      onLeave={onLeave}
    />
  ));
}

interface LiveElementProps {
  id: string;
  live: LiveRef | undefined;
  opacity: number;
  active: boolean;
  canEdit: boolean;
  controller: BoardController;
  interactions: Interactions;
  render: RenderLive;
  register: (id: string, node: HTMLElement | null) => void;
  onLeave: () => void;
}

/** One live element. Memoized on what it shows, so moving it around never draws its rows or chart again. */
const LiveElement = memo(function LiveElement({ id, live, opacity, active, canEdit, controller: c, interactions: ia, render, register, onLeave }: LiveElementProps) {
  const node = useRef<HTMLDivElement>(null);
  const setNode = useCallback(
    (el: HTMLDivElement | null) => {
      node.current = el;
      register(id, el);
    },
    [id, register],
  );

  // Also once a source is picked: the choice it was picked from is gone, and the focus with it.
  useEffect(() => {
    if (active && !node.current?.contains(document.activeElement)) node.current?.focus({ preventScroll: true });
  }, [active, live]);

  // Scrolling goes to the list or chart, but zooming stays the board's. Not passive: the page must not zoom.
  useEffect(() => {
    const el = node.current;
    if (!el || !active) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.parentElement!.getBoundingClientRect();
      ia.wheel({ x: e.clientX - r.left, y: e.clientY - r.top }, e.deltaX, e.deltaY, true);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [active, ia]);

  if (!live) return null;

  // On the way down, as choosing a source keeps its keys to itself.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Choosing another source: the first Escape only closes the choice.
    if (live.source && e.target instanceof Element && e.target.closest('fieldset')) return;
    e.stopPropagation();
    c.leaveLive();
    onLeave();
  };

  return (
    <div
      ref={setNode}
      {...{ [ATTRIBUTE]: '' }}
      role="group"
      aria-label={c.liveLabel?.(live.type)}
      tabIndex={-1}
      // What is not being used is part of the board, which walks its elements itself (Tab, the outline).
      inert={!active}
      onKeyDownCapture={onKeyDown}
      className="absolute left-0 top-0 origin-top-left cursor-auto select-text rounded-lg outline-none data-[active]:z-10 data-[active]:ring-2 data-[active]:ring-primary"
      data-active={active ? '' : undefined}
      style={{ opacity }}
    >
      {render({
        live,
        active,
        onSourceChange: canEdit ? (source) => c.apply({ type: 'set', id, patch: { live: { ...live, source } } }) : undefined,
      })}
    </div>
  );
});
