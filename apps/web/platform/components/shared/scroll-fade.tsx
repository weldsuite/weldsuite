import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

/**
 * A row that scrolls sideways when there is more than fits: its edges fade
 * where there is more to see, a chevron there scrolls on, and (with
 * `wheelScrolls`) a mouse wheel scrolls it. Each end is a marker watched by an IntersectionObserver
 * (scroll-driven animations are not widely available yet); scroll padding
 * keeps a focused item out of the fades. `className` styles the row itself,
 * `outerClassName` the box around it.
 */
export function ScrollFade({
  children,
  className,
  outerClassName,
  wheelScrolls = false,
}: Readonly<{
  children: ReactNode;
  className?: string;
  outerClassName?: string;
  /**
   * An up/down mouse wheel scrolls the row sideways. Only for a row on
   * something that doesn't scroll itself (the board's tool row): on a page
   * the wheel would move the page and the row at once.
   */
  wheelScrolls?: boolean;
}>) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  // Native and not passive, so it can keep the wheel from the page, and only while the row has further to go.
  useEffect(() => {
    const el = ref.current;
    if (!el || !wheelScrolls) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const room = delta > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
      if (room < 1) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [wheelScrolls]);
  const startMark = useRef<HTMLSpanElement>(null);
  const endMark = useRef<HTMLSpanElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const root = ref.current;
    const first = startMark.current;
    const last = endMark.current;
    if (!root || !first || !last || typeof IntersectionObserver === 'undefined') return;
    // rootMargin: sub-pixel widths can leave a marker a fraction of a pixel short of fully visible.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          const more = intersectionRatio < 1;
          setEdges((e) => (target === first ? { ...e, start: more } : { ...e, end: more }));
        }
      },
      { root, threshold: 1, rootMargin: '1px' },
    );
    observer.observe(first);
    observer.observe(last);
    return () => observer.disconnect();
  }, []);
  const start = edges.start ? 'transparent, black 32px' : 'black, black 32px';
  const end = edges.end ? 'black calc(100% - 32px), transparent' : 'black calc(100% - 32px), black';
  const mask = `linear-gradient(to right, ${start}, ${end})`;
  const scroll = (dir: -1 | 1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' });
  };
  // Out of the tab order: every item in the row can be reached with Tab anyway.
  const chevron = (dir: -1 | 1) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={dir < 0 ? t.weldboard.editor.scrollBack : t.weldboard.editor.scrollMore}
      title={dir < 0 ? t.weldboard.editor.scrollBack : t.weldboard.editor.scrollMore}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => scroll(dir)}
      className={cn(
        'absolute top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground [&_svg]:size-3.5',
        dir < 0 ? 'left-0' : 'right-0',
      )}
    >
      {dir < 0 ? <ChevronLeft /> : <ChevronRight />}
    </button>
  );
  return (
    <div className={cn('relative flex min-w-0', outerClassName)}>
      <div
        ref={ref}
        className={cn('relative flex min-w-0 flex-1 items-center overflow-x-auto scroll-px-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}
        style={edges.start || edges.end ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      >
        {/* Out of the row, so its gap does not move the first item. */}
        <span ref={startMark} aria-hidden className="absolute inset-y-0 left-0 w-px" />
        {children}
        <span ref={endMark} aria-hidden className="w-px shrink-0 self-stretch" />
      </div>
      {edges.start && chevron(-1)}
      {edges.end && chevron(1)}
    </div>
  );
}
