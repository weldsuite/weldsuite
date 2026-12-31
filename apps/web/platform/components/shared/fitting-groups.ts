import { useLayoutEffect, useRef, useState } from 'react';

/**
 * How many leading groups of a toolbar fit in `available` px, given each group's
 * width and the `gap` between them. When not all fit, room is kept for the
 * trailing "More" button (`moreWidth`).
 */
export function fitGroups(widths: readonly number[], available: number, moreWidth: number, gap = 2): number {
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= available) return widths.length;
  const budget = available - moreWidth - gap;
  let used = 0;
  let count = 0;
  for (const w of widths) {
    const next = used + w + (count > 0 ? gap : 0);
    if (next > budget) break;
    used = next;
    count++;
  }
  return count;
}

/** Width of the "More" button, in px. */
const MORE_WIDTH = 28;

/**
 * Which of a toolbar's `count` groups are in the row, the others going behind
 * a trailing "More" button. `rowRef` is the row (`padding` px of it are not
 * for groups); `measureRef` is a hidden copy with every group as a child, so
 * widths are known for groups that aren't shown. A row
 * that wraps (on a phone, say) shows them all.
 */
export function useFittingGroups(count: number, { padding = 0 }: { padding?: number } = {}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [fitting, setFitting] = useState(count);
  const [moreOpen, setMoreOpen] = useState(false);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const read = () => setWidth(row.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  // Runs after every render: a group's width changes with its content (font size digits, a label).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const measure = measureRef.current;
    const row = rowRef.current;
    if (!measure || !row || width === 0) return;
    const widths = Array.from(measure.children, (child) => child.getBoundingClientRect().width);
    const next = getComputedStyle(row).flexWrap === 'wrap' ? count : fitGroups(widths, width - padding, MORE_WIDTH);
    if (next !== fitting) setFitting(next);
    if (next >= count && moreOpen) setMoreOpen(false);
  });

  return { rowRef, measureRef, fitting, moreOpen, setMoreOpen };
}

/** Whether a click inside the "More" popover did something: a button, or a choice in one of its menus or lists. A trigger that opens a menu or picker did not. */
export function clickActed(target: EventTarget): boolean {
  const el = target as HTMLElement;
  return !!(el.closest('[role^="menuitem"], [role="option"]') ?? el.closest('button:not([aria-haspopup])'));
}
