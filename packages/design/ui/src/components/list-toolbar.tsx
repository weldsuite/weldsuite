import * as React from 'react';
import { Plus, Search } from 'lucide-react';

import { cn } from '@weldsuite/ui/lib/utils';
import { Button } from '@weldsuite/ui/components/button';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import {
  FilterPills,
  type ActiveFilter,
  type FilterConfig,
} from '@weldsuite/ui/components/filter-pills';

export type { ActiveFilter, FilterConfig } from '@weldsuite/ui/components/filter-pills';

export interface ListToolbarCreateButton {
  label: string;
  onClick: () => void;
}

export interface ListToolbarProps {
  // ─── Filters ───────────────────────────────────────────────────────────
  /** Filter chip configs. Omit to hide the filter UI entirely. */
  filterConfigs?: FilterConfig[];
  /** Active filters (controlled). */
  filters?: ActiveFilter[];
  /** Called whenever filters are added / removed / edited. */
  onFiltersChange?: (filters: ActiveFilter[]) => void;
  /** Upper bound on concurrent filters. Defaults to 5. */
  maxFilters?: number;
  /**
   * Renders instead of the built-in filter pills, for an app that brings its
   * own (the platform's translated `FilterPills`). `filterConfigs` is then
   * not needed.
   */
  filterSlot?: React.ReactNode;

  // ─── Search ────────────────────────────────────────────────────────────
  /** Controlled search text. When undefined the search UI is hidden. */
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;

  // ─── Slots ─────────────────────────────────────────────────────────────
  /** Rendered first, before the filters and on small screens too: a back button. */
  leading?: React.ReactNode;
  /** Extra buttons rendered on the left (next to filter pills). */
  leftActionButtons?: React.ReactNode;
  /** Extra buttons rendered on the right, before the Create button. */
  actionButtons?: React.ReactNode;
  /** Primary CTA rendered at the far right. */
  createButton?: ListToolbarCreateButton;

  /**
   * On a phone, puts the left side on lines of its own above the buttons
   * instead of letting it scroll sideways: for a page whose controls are all needed.
   */
  wrapOnMobile?: boolean;

  // ─── Styling ───────────────────────────────────────────────────────────
  className?: string;
}

/**
 * Top-bar for list pages — direct port of the `Top Bar` block from
 * `apps/web/platform/components/entity-list/entity-list.tsx`. Filter pills on the
 * left (desktop), always-visible search on mobile, expandable icon-button
 * search on desktop, action-button slots, and a primary "Create" CTA.
 *
 * Controlled: callers own `search` and `filters` state, and render the
 * resulting filtered data in their own `ListTable` below.
 */
export function ListToolbar({
  filterConfigs,
  filters = [],
  onFiltersChange,
  maxFilters = 5,
  filterSlot,
  search,
  onSearchChange,
  searchPlaceholder,
  leading,
  leftActionButtons,
  actionButtons,
  createButton,
  wrapOnMobile = false,
  className,
}: Readonly<ListToolbarProps>) {
  const labels = useUiLabels();
  const searchPlaceholderText = searchPlaceholder ?? labels.listToolbar.searchPlaceholder;
  const [searchOpen, setSearchOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const showFilters = !!filterConfigs && filterConfigs.length > 0 && !!onFiltersChange;
  const showSearch = search !== undefined && !!onSearchChange;

  React.useEffect(() => {
    if (searchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [searchOpen]);

  return (
    <div
      className={cn(
        'flex items-center justify-between px-3 md:px-4 h-[53px] border-b border-border',
        wrapOnMobile && 'max-md:h-auto max-md:min-h-[53px] max-md:flex-wrap max-md:gap-2 max-md:py-2.5',
        className,
      )}
    >
      {/*
        Too many controls for the width (a period, a comparison and filters
        next to a right-hand button): they scroll sideways, the last one cut
        off as the hint, instead of running under the right-hand side. The
        padding keeps their focus rings from being clipped.
      */}
      <div
        className={cn(
          '-m-1 flex min-w-0 items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none]',
          wrapOnMobile && 'max-md:basis-full max-md:flex-wrap',
        )}
      >
        {leading}
        <div className="hidden md:flex items-center gap-2">
          {filterSlot ??
            (showFilters ? (
              <FilterPills
                filters={filters}
                filterConfigs={filterConfigs!}
                maxFilters={maxFilters}
                onFiltersChange={onFiltersChange!}
              />
            ) : null)}
          {leftActionButtons}
        </div>
      </div>

      {/* Mobile: search always visible */}
      {showSearch ? (
        <div className="md:hidden flex-1">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              aria-label={labels.search}
              placeholder={searchPlaceholderText}
              value={search}
              onChange={(e) => onSearchChange!(e.target.value)}
              className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        </div>
      ) : null}

      {/* Keeps its size; the padding leaves a gap after controls that scroll. */}
      <div className={cn('flex shrink-0 items-center gap-2 pl-3', wrapOnMobile && 'max-md:max-w-full max-md:flex-wrap max-md:pl-0')}>
        {/* Desktop: Search toggle */}
        {showSearch ? (
          <div className="relative hidden md:flex items-center">
            <div
              className={cn(
                'flex items-center transition-all duration-200 ease-out',
                searchOpen ? 'w-48' : 'w-8',
              )}
            >
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  'h-8 w-8 p-0 flex-shrink-0 transition-opacity duration-200',
                  searchOpen && 'opacity-0 pointer-events-none absolute',
                )}
                onClick={() => setSearchOpen(true)}
                aria-label={labels.search}
              >
                <Search className="h-4 w-4" />
              </Button>
              <div
                className={cn(
                  'relative transition-all duration-200 ease-out',
                  searchOpen ? 'opacity-100 w-48' : 'opacity-0 w-0 pointer-events-none',
                )}
              >
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  type="text"
                  aria-label={labels.search}
                  placeholder={searchPlaceholderText}
                  value={search}
                  onChange={(e) => onSearchChange!(e.target.value)}
                  onBlur={() => !search && setSearchOpen(false)}
                  className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          </div>
        ) : null}

        {actionButtons}

        {/* Create button */}
        {createButton ? (
          <Button
            size="sm"
            className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 relative z-10"
            onClick={createButton.onClick}
          >
            <Plus className="h-4 w-4 md:mr-0.5" />
            <span className="hidden md:inline">{createButton.label}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
