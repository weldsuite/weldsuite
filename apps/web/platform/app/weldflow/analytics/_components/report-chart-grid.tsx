import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';
import {
  CHART_HEIGHTS,
  GRID_GAP,
  GRID_ROW_HEIGHT,
  closestSize,
  growsLeft,
  placesFor,
  resizeChart,
  sameLayout,
  type ChartBox,
} from '../lib/chart-layout';
import { chartRects, heightOf, toRect, widthInColumns, type Gesture, type Rect } from '../lib/chart-rects';

/** On a chart's header: dragging it moves the chart. */
export const CHART_DRAG_HANDLE = 'chart-drag-handle';

/** How far the pointer moves before a press on a header is a drag. */
const DRAG_THRESHOLD = 4;
/** Dragging this close to the top or bottom of the page scrolls it. */
const SCROLL_EDGE = 60;
/** How fast a chart glides to its place: what is left of the way shrinks by two thirds every this many ms. */
const GLIDE = 55;
/** A frame that took longer than this, in ms, slows the glide down instead of making it skip. */
const LONGEST_FRAME = 24;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const mapRect = (value: (key: keyof Rect) => number): Rect => ({
  left: value('left'),
  top: value('top'),
  width: value('width'),
  height: value('height'),
});

function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

/** Follows the pointer until it is released; Escape cancels. The listeners are on the window: the chart moves in the page meanwhile. */
function followPointer(onMove: (event: PointerEvent) => void, onEnd: (cancelled: boolean) => void): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const end = (cancelled: boolean) => {
    listeners.abort();
    onEnd(cancelled);
  };
  window.addEventListener('pointermove', onMove, { signal });
  window.addEventListener('pointerup', () => end(false), { signal });
  window.addEventListener('pointercancel', () => end(true), { signal });
  window.addEventListener('keydown', (event) => event.key === 'Escape' && end(true), { signal });
  return () => listeners.abort();
}

/** What is left of a chart's way to its place. One that goes to another row fades in there: `fade` runs from 1 to 0. */
interface Glide extends Rect {
  fade: number;
}

/** Draws a card at `rect`, plus what is left of its glide, relative to its place in the grid. */
function drawCard({ style }: HTMLElement, place: Rect, rect: Rect, glide: Glide | undefined, onTop: boolean) {
  const now = mapRect((key) => rect[key] + (glide?.[key] ?? 0));
  const [x, y] = [now.left - place.left, now.top - place.top];
  style.transform = x || y ? `translate(${x}px, ${y}px)` : '';
  style.width = now.width === place.width ? '' : `${now.width}px`;
  style.height = now.height === place.height ? '' : `${now.height}px`;
  // A chart that fades in waits for its place to be free, behind the ones that glide away from there.
  style.opacity = glide?.fade ? `${Math.max(0, 1 - glide.fade * 4)}` : '';
  if (onTop) style.zIndex = '10';
  else style.zIndex = glide && !glide.fade ? '1' : '';
}

interface ReportChartGridProps {
  /** Every chart's position, in order. */
  boxes: ChartBox[];
  /** Charts can be dragged by their header and resized from their corner. */
  editing: boolean;
  onChange: (boxes: ChartBox[]) => void;
  renderChart: (id: string) => ReactNode;
}

/**
 * A report's charts in their rows. While `editing`, a chart follows the pointer
 * that drags or resizes it and the others make room. When it is let go it
 * glides to the closest place in a row, or the closest set size.
 */
export function ReportChartGrid({ boxes, editing, onChange, renderChart }: Readonly<ReportChartGridProps>) {
  const gridRef = useRef<HTMLDivElement>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const current = useRef(boxes);
  /** What is drawn: the layout in the page, and the chart that follows the pointer. */
  const shown = useRef<{ boxes: ChartBox[]; gesture: Gesture | null }>({ boxes, gesture: null });
  const glides = useRef(new Map<string, Glide>());
  /** The chart that was let go last: it stays above the others until it is in its place. */
  const lifted = useRef<string | null>(null);
  const frame = useRef(0);
  const [active, setActive] = useState<{ id: string; side?: 'left' | 'right' } | null>(null);

  useEffect(
    () => () => {
      stopFollowing.current?.();
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  /** Draws each card where it is now, relative to its place in the grid. */
  const paint = () => {
    const grid = gridRef.current;
    if (!grid) return;
    const { boxes: layout, gesture } = shown.current;
    const rects = chartRects(layout, grid.clientWidth, gesture);
    for (const box of layout) {
      const card = grid.querySelector<HTMLElement>(`[data-report-chart="${CSS.escape(box.id)}"] > *`);
      if (!card) continue;
      const glide = glides.current.get(box.id);
      const onTop = lifted.current === box.id && Boolean(gesture || glide);
      drawCard(card, toRect(box, grid.clientWidth), rects.get(box.id)!, glide, onTop);
    }
  };

  /** Goes to another layout or gesture. Whatever would jump glides there from where it is drawn now. */
  const glideTo = (next: { boxes: ChartBox[]; gesture: Gesture | null }) => {
    const width = gridRef.current?.clientWidth ?? 0;
    const before = chartRects(shown.current.boxes, width, shown.current.gesture);
    const after = chartRects(next.boxes, width, next.gesture);
    const oldBoxes = new Map(shown.current.boxes.map((box) => [box.id, box]));
    const oldRow = oldBoxes.get(lifted.current ?? '')?.y;
    const newRow = next.boxes.find((box) => box.id === lifted.current)?.y;
    const oldGlides = glides.current;
    shown.current = next;
    glides.current = new Map();
    if (!reducedMotion()) {
      for (const box of next.boxes) {
        const [from, to, old, glide] = [before.get(box.id), after.get(box.id)!, oldBoxes.get(box.id), oldGlides.get(box.id)];
        if (!from || !old) continue;
        // To another row, on its own: gliding there would take it through other charts.
        const alone = old.x !== box.x || (old.y === oldRow) !== (box.y === newRow);
        const otherRow = old.y !== box.y && alone && lifted.current !== box.id;
        glides.current.set(
          box.id,
          otherRow
            ? { ...mapRect(() => 0), fade: 1 }
            : { ...mapRect((key) => from[key] + (glide?.[key] ?? 0) - to[key]), fade: glide?.fade ?? 0 },
        );
      }
    }
    paint();

    cancelAnimationFrame(frame.current);
    let last = performance.now();
    const step = (now: number) => {
      const left = Math.exp(-Math.min(Math.max(0, now - last), LONGEST_FRAME) / GLIDE);
      last = now;
      for (const [id, glide] of glides.current) {
        const rest = mapRect((key) => glide[key] * left);
        const fade = glide.fade * left;
        if (fade < 0.01 && Object.values(rest).every((value) => Math.abs(value) < 0.5)) glides.current.delete(id);
        else glides.current.set(id, { ...rest, fade });
      }
      paint();
      if (glides.current.size > 0) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  /** Keeps the chart with the pointer. */
  const follow = (gesture: Gesture) => {
    lifted.current = gesture.id;
    shown.current.gesture = gesture;
    paint();
  };

  useLayoutEffect(() => {
    current.current = boxes;
    if (editing) {
      glideTo({ boxes, gesture: shown.current.gesture });
      return;
    }
    cancelAnimationFrame(frame.current);
    glides.current.clear();
    shown.current = { boxes, gesture: null };
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- glideTo and paint only read refs
  }, [boxes, editing]);

  const change = (next: ChartBox[]) => {
    if (sameLayout(next, current.current)) return;
    current.current = next;
    onChange(next);
  };

  /** Lets go of the chart, or puts everything back. */
  const release = (start: ChartBox[], cancelled: boolean) => {
    setActive(null);
    glideTo({ boxes: shown.current.boxes, gesture: null });
    if (cancelled) change(start);
  };

  const startDrag = (event: ReactPointerEvent, id: string) => {
    const grid = gridRef.current;
    const start = boxes;
    const box = start.find((other) => other.id === id);
    if (!grid || !box) return;

    const width = grid.clientWidth;
    const from = toRect(box, width);
    const options = placesFor(start, id).map((option) => {
      const place = toRect(option.find((other) => other.id === id)!, width);
      return { option, x: place.left + place.width / 2, y: place.top + place.height / 2 };
    });
    const scroller = scrollParent(grid);
    const origin = grid.getBoundingClientRect();
    const grab = { x: event.clientX - origin.left - from.left, y: event.clientY - origin.top - from.top };
    const pressed = { x: event.clientX, y: event.clientY };
    let pointer = pressed;
    let dragging = false;
    let scrollFrame = 0;

    const update = () => {
      const rect = grid.getBoundingClientRect();
      const left = pointer.x - rect.left - grab.x;
      const top = pointer.y - rect.top - grab.y;
      const x = left + from.width / 2;
      const y = top + from.height / 2;
      const distance = (option: { x: number; y: number }) => Math.hypot(option.x - x, option.y - y);
      follow({ ...from, kind: 'move', id, left, top });
      change(options.reduce((best, option) => (distance(option) < distance(best) ? option : best), options[0]!).option);
    };
    const scroll = () => {
      scrollFrame = requestAnimationFrame(scroll);
      if (!scroller) return;
      const edges = scroller.getBoundingClientRect();
      const above = edges.top + SCROLL_EDGE - pointer.y;
      const below = pointer.y - (edges.bottom - SCROLL_EDGE);
      const by = above > 0 ? -above / 4 : Math.max(0, below) / 4;
      if (by === 0) return;
      scroller.scrollBy(0, by);
      update();
    };

    stopFollowing.current = followPointer(
      (move) => {
        pointer = { x: move.clientX, y: move.clientY };
        if (!dragging) {
          if (Math.hypot(pointer.x - pressed.x, pointer.y - pressed.y) < DRAG_THRESHOLD) return;
          dragging = true;
          grid.setPointerCapture(move.pointerId);
          setActive({ id });
          scrollFrame = requestAnimationFrame(scroll);
        }
        update();
      },
      (cancelled) => {
        cancelAnimationFrame(scrollFrame);
        if (dragging) release(start, cancelled);
      },
    );
  };

  const startResize = (event: ReactPointerEvent, id: string, handle: HTMLElement) => {
    const grid = gridRef.current;
    const start = boxes;
    const box = start.find((other) => other.id === id);
    if (!grid || !box) return;
    const side = handle.dataset.resize as 'left' | 'right';
    const from = toRect(box, grid.clientWidth);
    const pressed = { x: event.clientX, y: event.clientY };
    grid.setPointerCapture(event.pointerId);
    setActive({ id, side });
    stopFollowing.current = followPointer(
      (move) => {
        const width = from.width + (move.clientX - pressed.x) * (side === 'left' ? -1 : 1);
        const height = from.height + move.clientY - pressed.y;
        follow({ kind: 'resize', id, side, width, height });
        change(
          resizeChart(start, id, {
            w: widthInColumns(width, grid.clientWidth),
            h: closestSize(CHART_HEIGHTS, (height + GRID_GAP) / (GRID_ROW_HEIGHT + GRID_GAP)),
          }),
        );
      },
      (cancelled) => release(start, cancelled),
    );
  };

  const handlePointerDown = (event: ReactPointerEvent, box: ChartBox) => {
    if (!editing || event.button !== 0 || !event.isPrimary) return;
    const target = event.target as HTMLElement;
    const handle = target.closest<HTMLElement>('[data-resize]');
    if (handle) startResize(event, box.id, handle);
    else if (target.closest(`.${CHART_DRAG_HANDLE}`) && !target.closest('[data-slot=card-action]')) startDrag(event, box.id);
  };

  return (
    <div className="@container w-full">
      {/* On a narrow page the charts are one below the other; they are not edited there. */}
      <div
        ref={gridRef}
        className={cn(
          'relative grid gap-4',
          editing ? 'grid-cols-12' : 'grid-cols-1 @2xl:grid-cols-12',
          // The grid captures the pointer: nothing else on the page reacts to it, and this is the cursor everywhere.
          active && !active.side && 'cursor-grabbing',
          active?.side === 'left' && 'cursor-nesw-resize',
          active?.side === 'right' && 'cursor-nwse-resize',
        )}
      >
        {boxes.map((box) => {
          const isActive = active?.id === box.id;
          const isDragged = isActive && !active.side;
          const side = (isActive && active.side) || (growsLeft(box) ? 'left' : 'right');
          return (
            <div
              key={box.id}
              data-report-chart={box.id}
              role="presentation"
              className={cn(
                'relative min-w-0 rounded-lg',
                isDragged && 'bg-primary/10',
                editing ? '[grid-column:span_var(--chart-columns)]' : '@2xl:[grid-column:span_var(--chart-columns)]',
              )}
              style={{ '--chart-columns': box.w, height: heightOf(box.h) } as CSSProperties}
              onPointerDown={(event) => handlePointerDown(event, box)}
            >
              {/* The page's own colour, so that a chart that moves covers what is behind it. */}
              <div
                className={cn(
                  'relative h-full rounded-lg',
                  editing && 'bg-background',
                  isActive && 'ring-6 ring-background outline-2 outline-offset-6 outline-primary',
                )}
              >
                {renderChart(box.id)}
                {editing && (
                  <span
                    aria-hidden
                    data-resize={side}
                    className={cn(
                      'absolute bottom-0 size-6 touch-none select-none after:absolute after:bottom-1.5 after:size-2 after:border-b-2 after:border-muted-foreground',
                      side === 'left'
                        ? 'left-0 cursor-nesw-resize after:left-1.5 after:border-l-2'
                        : 'right-0 cursor-nwse-resize after:right-1.5 after:border-r-2',
                    )}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
