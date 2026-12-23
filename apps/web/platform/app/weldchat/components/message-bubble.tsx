import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { cn } from '@/lib/utils';

/*
 * A message as the WeldChat mobile apps draw it (`MessageMetrics` in
 * apps/ios/Apps/WeldChat/Sources/Channel/MessageRow.swift and
 * apps/android/.../ui/channel/MessageViews.kt): a bubble with 24px corners
 * and one flat colour; yours light blue on the right, its bottom right corner
 * sharp; everyone else's grey on the left, its bottom left corner sharp (and
 * its top left one after the first of a run), their 28px avatar beside the
 * last bubble of a run and their name inside the first. The text is 15px on
 * 24px lines (1px under the apps' 16px), the time 11px in the bubble's bottom
 * right corner.
 */

/** The avatar beside others' bubbles: 28px, its corners 3px rounder than the platform's 32%. */
export const AVATAR_CLASS = 'h-7 w-7 rounded-[12px]';

/** A bubble: 24px corners, the text 16px in from its sides. */
const BUBBLE_BASE = 'relative w-fit max-w-full rounded-[24px] px-4';
const BUBBLE_PADDING_X = 16;
export const BUBBLE_OWN = 'bg-[#DBEAFE] rounded-br-[6px] dark:bg-[#1E3A5F]';
export const BUBBLE_THEIRS = 'bg-[#F0F0F0] rounded-bl-[6px] dark:bg-[#2A2C30]';
/** After the first of someone else's run: its top left corner sharp as well. */
export const BUBBLE_CONTINUES_RUN = 'rounded-tl-[6px]';
const TIME_OWN = 'text-[#1E3A5F]/55 dark:text-[#BFDBFE]/60';
/** The text's line height, and the room kept free for the time after the last line (a gap and the time). */
const TEXT_LINE = 24;
const TIME_GAP = 9;

/** Where a row's bubbles go: yours on the right; others' after their avatar, or at the edge in a one-on-one chat. */
export type RowLayout = 'mine' | 'theirs' | 'theirsBare';

export function rowLayout(mine: boolean, showsAuthor: boolean): RowLayout {
  if (mine) return 'mine';
  return showsAuthor ? 'theirs' : 'theirsBare';
}

/**
 * Where a bubble's time goes, as the mobile apps place it: after the last
 * line when the text runs over more than one line and the time fits there,
 * else in the corner under the text. Returns the width the text then needs
 * (its last line and the time), or null for the corner.
 */
function useTimeBeside(
  textRef: RefObject<HTMLDivElement | null>,
  timeRef: RefObject<HTMLSpanElement | null>,
  content: unknown,
): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const text = textRef.current;
    const time = timeRef.current;
    const column = text?.parentElement?.parentElement;
    // Without layout (jsdom has no range rects), the time stays in the corner.
    const canMeasure = typeof ResizeObserver !== 'undefined' && typeof Range.prototype.getClientRects === 'function';
    if (!text || !time || !column || !canMeasure) return;
    const measure = () => {
      const box = text.getBoundingClientRect();
      const range = document.createRange();
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      let last: DOMRect | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        const rects = range.getClientRects();
        if (rects.length > 0) last = rects[rects.length - 1];
      }
      // One line, or something under the last line of text (a file, a
      // blank line): the corner.
      if (!last || last.top - box.top < TEXT_LINE / 2 || box.bottom - last.bottom > TEXT_LINE / 2) {
        setWidth(null);
        return;
      }
      const needed = last.right - box.left + time.getBoundingClientRect().width + TIME_GAP;
      setWidth(needed <= column.clientWidth - BUBBLE_PADDING_X * 2 ? Math.ceil(needed) : null);
    };
    measure();
    // The column's width, and the text's own size (it wraps anew when a font
    // loads): either can move the last line.
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    observer.observe(text);
    return () => observer.disconnect();
  }, [textRef, timeRef, content]);
  return width;
}

/** A message's bubble: the author's line (others' first of a run), the text, and the time in its corner. */
export function MessageBubble({
  mine,
  continuesRun,
  header,
  time,
  fullTime,
  content,
  testId,
  aside,
  children,
}: Readonly<{
  mine: boolean;
  continuesRun?: boolean;
  header?: ReactNode;
  time: string;
  fullTime: string;
  /** What the text is made of: the time's place is measured again when it changes. */
  content: unknown;
  testId?: string;
  /** Outside the bubble, level with its middle on the side away from its author (a message's menu). */
  aside?: ReactNode;
  children: ReactNode;
}>) {
  const textRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const besideWidth = useTimeBeside(textRef, timeRef, content);
  const beside = besideWidth !== null;
  return (
    <div
      className={cn(
        BUBBLE_BASE,
        mine ? BUBBLE_OWN : BUBBLE_THEIRS,
        !mine && continuesRun && BUBBLE_CONTINUES_RUN,
        // 14px over and under a line, as the apps' bubble: one line of text
        // and the time under it make a 56px bubble; the author's line sits
        // nearer the top.
        header ? 'pt-[9px]' : 'pt-3',
        beside || !time ? 'pb-3' : 'pb-[7px]',
      )}
    >
      {header && <div className="mb-0.5">{header}</div>}
      <div
        ref={textRef}
        data-testid={testId}
        className="text-[15px] leading-6 text-foreground whitespace-pre-wrap break-words"
        style={beside ? { minWidth: besideWidth } : undefined}
      >
        {children}
      </div>
      {time && (
        <span
          className={cn(
            'block whitespace-nowrap text-right text-[11px] leading-[13px]',
            mine ? TIME_OWN : 'text-muted-foreground',
            beside && 'absolute bottom-[7px] right-4',
          )}
        >
          {/* Measured for the room it needs: the line under the text is as wide as the bubble. */}
          <span ref={timeRef} title={fullTime}>
            {time}
          </span>
        </span>
      )}
      {aside && <div className={cn('absolute top-1/2 -translate-y-1/2', mine ? 'right-full mr-0.5' : 'left-full ml-0.5')}>{aside}</div>}
    </div>
  );
}

/**
 * A row's bubble and what hangs under it, on its side. Others' get the
 * avatar column: the avatar level with the bottom of the bubble (of the
 * files, for a message of only files), kept free on the rows before it.
 * 24px stays free on the other side, so a bubble shows which side it is on.
 */
export function MessageRowFrame({
  layout,
  avatar,
  first,
  rest,
  avatarBesideMine = false,
}: Readonly<{
  layout: RowLayout;
  avatar?: ReactNode;
  first: ReactNode;
  rest?: ReactNode;
  /** Yours with your avatar too, on the right, as in a document's comment cards (WeldChat leaves it out). */
  avatarBesideMine?: boolean;
}>) {
  if (layout === 'mine' && avatarBesideMine) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_28px] gap-x-[5px] pl-6">
        <div className="col-start-1 row-start-1 flex min-w-0 flex-col items-end">{first}</div>
        <div className="col-start-2 row-start-1 self-end">{avatar}</div>
        {rest && <div className="col-start-1 row-start-2 flex min-w-0 flex-col items-end *:mt-1">{rest}</div>}
      </div>
    );
  }
  if (layout === 'theirs') {
    return (
      <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-[5px] pr-6">
        <div className="col-start-1 row-start-1 self-end">{avatar}</div>
        <div className="col-start-2 row-start-1 min-w-0">{first}</div>
        {rest && <div className="col-start-2 row-start-2 flex min-w-0 flex-col *:mt-1">{rest}</div>}
      </div>
    );
  }
  const end = layout === 'mine';
  return (
    <div className={cn('flex min-w-0 flex-col', end ? 'items-end pl-6' : 'items-start pr-6')}>
      {first}
      {rest && <div className={cn('flex w-full min-w-0 flex-col *:mt-1', end && 'items-end')}>{rest}</div>}
    </div>
  );
}

/** A message's time: "11:12 AM", in the reader's language. */
export function shortTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(getIntlLocale(getLocale()), { hour: 'numeric', minute: '2-digit' });
}

/** A message's date and time in full, for its tooltip. */
export function formatFullTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(getIntlLocale(getLocale()));
}
