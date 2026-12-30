import { useLayoutEffect, useRef, useState, type ReactNode, type WheelEvent } from 'react';
import { COL_HEADER_HEIGHT, type Rect } from '../grid/geometry';

/** A comment card's width, as WeldDocs' beside the pages. */
const CARD_WIDTH = 300;
/** Between the card and its cell, and the grid's edges. */
const GAP = 8;

interface FloatingCardProps {
  cell: Rect | null;
  /** The grid's size, and the row headers' width. */
  view: { width: number; height: number; headerW: number };
  /** Wheel turns over a card that does not scroll itself scroll the grid. */
  onWheel: (e: WheelEvent) => void;
  children: ReactNode;
}

/**
 * Where a comment card floats over the grid, as in Google Sheets: right of
 * its cell, top to top; left of it when the right has no room; kept inside
 * the grid. With no cell (`null`), or while the cell is scrolled away, it is
 * hidden but stays, so what is typed in it is kept.
 */
export function FloatingCommentCard({ cell, view, onWheel, children }: FloatingCardProps) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const inView = !!cell && cell.y + cell.h > COL_HEADER_HEIGHT && cell.y < view.height && cell.x + cell.w > view.headerW && cell.x < view.width;
  const maxHeight = Math.max(120, view.height - COL_HEADER_HEIGHT - 2 * GAP);
  const scrolls = height > maxHeight;
  let left = 0;
  let top = 0;
  if (cell) {
    left = cell.x + cell.w + GAP;
    if (left + CARD_WIDTH > view.width - GAP) left = cell.x - CARD_WIDTH - GAP;
    if (left < view.headerW + GAP) left = Math.max(view.headerW + GAP, view.width - CARD_WIDTH - GAP);
    const lowest = Math.max(COL_HEADER_HEIGHT + GAP, view.height - Math.min(height, maxHeight) - GAP);
    top = Math.min(Math.max(cell.y, COL_HEADER_HEIGHT + GAP), lowest);
  }
  return (
    <div
      data-comment-card=""
      hidden={!inView}
      className={`absolute z-30 ${scrolls ? 'overflow-y-auto rounded-lg' : ''}`}
      style={{ left, top, width: CARD_WIDTH, maxHeight }}
      onWheel={scrolls ? undefined : onWheel}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}

/** Asking an agent, beside the active cell: hidden while one of `covered` (an open comment, an edit) is there. */
export function FloatingAskCard({ cell, covered, children, ...card }: FloatingCardProps & { covered: readonly unknown[] }) {
  if (!children) return null;
  return (
    <FloatingCommentCard cell={covered.some(Boolean) ? null : cell} {...card}>
      {children}
    </FloatingCommentCard>
  );
}
