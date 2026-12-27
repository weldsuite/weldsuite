import React, { ReactNode } from 'react';
import { cn } from '@weldsuite/ui/lib/utils';

/** Container sizes the list can step aside below: Tailwind's `@4xl` (56rem) to `@7xl` (80rem). */
export type ListHiddenBelow = '4xl' | '5xl' | '6xl' | '7xl';

// Whole class names, so Tailwind finds them. Hidden by default, shown once the
// layout (the `list-detail` container) is at least that wide.
const LIST_HIDDEN_BELOW_CLASSES: Record<ListHiddenBelow, string> = {
  '4xl': 'hidden @4xl/list-detail:flex',
  '5xl': 'hidden @5xl/list-detail:flex',
  '6xl': 'hidden @6xl/list-detail:flex',
  '7xl': 'hidden @7xl/list-detail:flex',
};

export interface ListDetailLayoutProps {
  /** The list/sidebar content */
  list: ReactNode;
  /** The detail/main content area */
  children: ReactNode;
  /** Width of the list sidebar (default: 420px) */
  listWidth?: number | string;
  /** Additional className for the container */
  className?: string;
  /** Additional className for the list container */
  listClassName?: string;
  /** Additional className for the detail container */
  detailClassName?: string;
  /**
   * Whether a detail item is currently selected. Controls the responsive
   * mobile behaviour: when `true` the list is hidden and the detail pane is
   * shown on small screens; when `false` the list is shown and the detail
   * pane is hidden. On `md+` both are always visible. Defaults to `false`.
   *
   * Callers wired to a router typically derive this from the pathname, e.g.
   * `pathname !== basePath && pathname.startsWith(basePath)`.
   */
  isDetailSelected?: boolean;
  /**
   * With a detail selected, hide the list while the layout itself (not the
   * window) is narrower than this container size, so the detail gets the
   * whole width, as on a phone. For a detail that is no use squeezed beside
   * the list, such as a call. Left out, the list shows on every `md+` width.
   */
  listHiddenBelow?: ListHiddenBelow;
}

export function ListDetailLayout({
  list,
  children,
  listWidth = 420,
  className,
  listClassName,
  detailClassName,
  isDetailSelected = false,
  listHiddenBelow,
}: Readonly<ListDetailLayoutProps>) {
  const widthStyle = typeof listWidth === 'number' ? `${listWidth}px` : listWidth;
  // Below `md` a selected detail hides the list anyway; the container query
  // only takes over above it.
  const hiddenListClasses = listHiddenBelow ? LIST_HIDDEN_BELOW_CLASSES[listHiddenBelow] : 'hidden md:flex';

  return (
    <div
      data-slot="list-detail-layout"
      className={cn(
        'flex h-full w-full overflow-hidden bg-white dark:bg-background',
        // Only a layout that asks for it is a container: one would change
        // which container the detail's own unnamed container queries see.
        listHiddenBelow && '@container/list-detail',
        className,
      )}
    >
      {/* List/Sidebar - full width on mobile, fixed width on desktop, hidden on mobile when detail is selected */}
      <div
        className={cn(
          'bg-white dark:bg-background md:border-r border-gray-200 dark:border-border flex flex-col h-full overflow-hidden',
          'w-full md:w-[var(--list-width)] md:min-w-[var(--list-width)] md:max-w-[var(--list-width)]',
          isDetailSelected && hiddenListClasses,
          listClassName,
        )}
        style={{ '--list-width': widthStyle } as React.CSSProperties}
      >
        {list}
      </div>

      {/* Detail/Main Content Area - hidden on mobile when no detail selected */}
      <div
        className={cn(
          'flex-1 flex h-full overflow-hidden',
          'w-full',
          !isDetailSelected && 'hidden md:flex',
          detailClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
