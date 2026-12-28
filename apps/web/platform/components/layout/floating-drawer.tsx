import * as React from 'react';
import { cn } from '@/lib/utils';

/** Desktop width of the drawers (WeldAgent, notifications, …) in px; side panels that sit beside them match it. */
export const FLOATING_DRAWER_WIDTH = 400;

interface FloatingDrawerProps extends React.ComponentPropsWithoutRef<'div'> {
  isOpen: boolean;
  /** Desktop width in px. Mobile is always a full-screen sheet. */
  width?: number;
  /** Skip the open animation (e.g. when swapping between drawers). */
  skipAnimation?: boolean;
}

/**
 * Shared shell for the top-nav drawers (notifications / calendar / agent).
 *
 * It renders as an in-flow flex sibling inside `ModuleContent`'s content row —
 * a fixed-width column stretched to fill the row height, attached with a
 * `border-l` divider exactly like the object panels. There is no positioning
 * or reservation logic here. On mobile it becomes a full-screen sheet on top
 * of the content.
 *
 * Renders nothing while closed. Callers supply the drawer's header + body as
 * children (keep them in the usual `flex flex-col` / `flex-1` pattern).
 */
export function FloatingDrawer({
  isOpen,
  width = FLOATING_DRAWER_WIDTH,
  skipAnimation,
  className,
  style,
  children,
  ...rest
}: Readonly<FloatingDrawerProps>) {
  if (!isOpen) return null;

  return (
    <div
      {...rest}
      className={cn(
        'flex flex-col overflow-hidden bg-background',
        // Desktop: in-flow column in the content row, divided by a left border.
        'md:h-full md:shrink-0 md:border-l md:border-border',
        // Mobile: full-screen sheet below the mobile header.
        'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-[56px] max-md:z-50 max-md:!w-full',
        !skipAnimation && 'animate-in slide-in-from-right-10 fade-in-0 duration-300 ease-smooth',
        className,
      )}
      style={{ width, ...style }}
    >
      {children}
    </div>
  );
}
