import * as React from 'react';
import { usePathname } from '@/lib/router';
import { cn } from '@/lib/utils';
import { GlideIndicator } from '@weldsuite/ui/components/glide-indicator';
import { SidebarMenuButton } from '@weldsuite/ui/components/sidebar';

/**
 * The module sidebar's highlight: which row carries it, and how it moves.
 *
 * Opening a page renders the whole page in one go, and nothing can start moving
 * until that is done. So the highlight leaves on the press, like the Mac's own
 * sidebars: by the time the click opens the page the browser already runs the
 * glide apart from the page's work, and it stays smooth however heavy the page is.
 */

/** A drag, not a click: the same distance dnd-kit uses for the rows that can be reordered. */
const DRAG_DISTANCE = 5;
/** How long after a click the address may take to change; after that the page isn't opening (unsaved changes). */
const OPEN_TIMEOUT_MS = 250;

/** The row being opened, from the press until the address has changed. */
let openingRow: string | null = null;
let openTimeout: ReturnType<typeof setTimeout> | undefined;
let release: AbortController | undefined;
const listeners = new Set<() => void>();

function setOpeningRow(row: string | null) {
  clearTimeout(openTimeout);
  release?.abort();
  if (openingRow === row) return;
  openingRow = row;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A plain press of the row itself: not a new tab, and not a button inside the row. */
function opensRow(event: React.MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const control = (event.target as Element).closest('button, [role="button"]');
  return !control || control === event.currentTarget || !event.currentTarget.contains(control);
}

/** Puts the highlight back when the press doesn't become a click: let go elsewhere, or dragged. */
function watchRelease(startX: number, startY: number) {
  release = new AbortController();
  const options = { signal: release.signal, capture: true };
  const cancel = () => setOpeningRow(null);
  // The click follows the release at once, and takes over from here.
  window.addEventListener('pointerup', () => { openTimeout = setTimeout(cancel); }, options);
  window.addEventListener('pointercancel', cancel, options);
  window.addEventListener('dragstart', cancel, options);
  window.addEventListener('pointermove', (event) => {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > DRAG_DISTANCE) cancel();
  }, options);
}

/** Runs `task` once the browser has drawn what just changed. */
function afterPaint(task: () => void) {
  requestAnimationFrame(() => setTimeout(task));
}

/**
 * Whether this row carries the highlight, and the handlers that move it here.
 * `row` is what the row opens; `isActive` whether that is the open page.
 */
export function useSidebarRow(row: string, isActive: boolean) {
  const isLit = React.useSyncExternalStore(
    subscribe,
    () => (openingRow === null ? isActive : openingRow === row),
    () => isActive,
  );
  return {
    isLit,
    handlers: {
      onPointerDown: (event: React.PointerEvent) => {
        // A finger may be about to scroll: there the highlight waits for the click.
        if (event.pointerType === 'touch' || !opensRow(event)) return;
        setOpeningRow(row);
        watchRelease(event.clientX, event.clientY);
      },
      onClick: (event: React.MouseEvent) => {
        if (!opensRow(event)) return;
        if (!isLit) {
          // The keyboard and a finger don't press first: let the highlight
          // leave, then open the page with the same click again.
          const target = event.currentTarget as HTMLElement;
          event.preventDefault();
          setOpeningRow(row);
          afterPaint(() => target.click());
          return;
        }
        setOpeningRow(row);
        openTimeout = setTimeout(() => setOpeningRow(null), OPEN_TIMEOUT_MS);
      },
    },
  };
}

/** Lets the open page decide again once the address has changed. Used once, by the sidebar itself. */
export function useSidebarRowSettling() {
  const pathname = usePathname();
  React.useEffect(() => setOpeningRow(null), [pathname]);
}

/** The highlight. Render it in the row that is lit, inside the row's `relative` box. */
export function SidebarRowMark() {
  const pathname = usePathname();
  return (
    <GlideIndicator
      // Each module has its own menu: the mark doesn't travel between two of them.
      scope={pathname.split('/')[1]}
      className="absolute inset-0 -z-10 rounded-md bg-sidebar-accent"
    />
  );
}

/**
 * A row's hover, lighter than the highlight itself. The highlight stays one
 * clear shape as it slides over the hovered row, and where the two overlap the
 * colour is exactly the highlight's, so nothing changes when the pointer leaves.
 */
export const SIDEBAR_ROW_HOVER = 'transition-colors hover:bg-sidebar-accent/60';

/**
 * The link or button inside a row with a highlight: it has no fill of its own,
 * and its weight and colour change along with the glide instead of at once.
 * Padding stays out of the transition: a title that makes room for the row's
 * buttons is cut off at once.
 */
export const SIDEBAR_ROW_BUTTON =
  'transition-[color,font-weight] duration-200 ease-(--ease-smooth) hover:bg-transparent active:bg-transparent data-[active=true]:bg-transparent';

interface SidebarRowButtonProps
  extends Omit<React.ComponentProps<typeof SidebarMenuButton>, 'isActive' | 'tooltip' | 'onClick' | 'onPointerDown'> {
  /** What the row opens. */
  row: string;
  /** Whether that is the open page. */
  isActive: boolean;
  /** Opens the page, on a row that isn't a link. */
  onOpen?: () => void;
}

/**
 * The button of a row a module draws itself (`customContent`), with the same
 * highlight as the rows of the menu. It goes inside a `relative` box, which
 * `SidebarMenuItem` is.
 */
export function SidebarRowButton({ row, isActive, onOpen, className, ...props }: Readonly<SidebarRowButtonProps>) {
  const { isLit, handlers } = useSidebarRow(row, isActive);
  return (
    <>
      {isLit && <SidebarRowMark />}
      <SidebarMenuButton
        isActive={isLit}
        {...props}
        {...handlers}
        onClick={(event) => {
          handlers.onClick(event);
          if (!event.defaultPrevented) onOpen?.();
        }}
        className={cn(SIDEBAR_ROW_BUTTON, 'transition-[color,font-weight,background-color] hover:bg-sidebar-accent/60', className)}
      />
    </>
  );
}
