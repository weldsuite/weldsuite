
import { useState, useMemo, useRef, useEffect } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Plus,
  Search,
  EllipsisVertical,
  Loader2,
  AlertCircle,
  XCircle,
  Pencil,
  Trash2,
  Copy,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ChevronRight,
} from 'lucide-react';
import { cn } from '@weldsuite/ui/lib/utils';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { FilterPills } from './filter-pills';
import { useIsMobile } from '../../hooks/use-is-mobile';
import { useMeetLabels } from '../../providers/meet-labels-provider';
import type {
  EntityListProps,
  ActiveFilter,
  GroupConfig,
  RowHandlers,
} from './types';
import { asText } from '@weldsuite/text';

/**
 * Whether the content around `node` overflows its scroll container, i.e. the
 * user has something to scroll. Only an ancestor that actually overflows
 * counts: `overflow-x-hidden` alone makes an element report `overflow-y: auto`.
 */
function hasScrollingAncestor(node: HTMLElement): boolean {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
      return true;
    }
  }
  return document.documentElement.scrollHeight > window.innerHeight + 1;
}

/** The optional box around the column header and rows (`listClassName`). */
function ListFrame({ className, children }: Readonly<{ className?: string; children: React.ReactNode }>) {
  if (!className) return <>{children}</>;
  return <div className={cn('overflow-clip [&>div:last-child]:-mb-px', className)}>{children}</div>;
}

type CreateButtonConfig = NonNullable<EntityListProps<{ id: string }>['createButton']>;

/** The top bar's create button: a plain button, or a menu when there are more ways to create. */
function CreateButton({ createButton }: Readonly<{ createButton: CreateButtonConfig }>) {
  const more = createButton.more ?? [];
  if (more.length === 0) {
    return (
      <Button
        size="sm"
        className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 relative z-10"
        onClick={createButton.onClick}
        // The label is hidden below md, where the button is just a "+".
        aria-label={createButton.label}
      >
        <Plus className="h-4 w-4 md:mr-0.5" />
        <span className="hidden md:inline">{createButton.label}</span>
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 relative z-10"
          // The label is hidden below md, where the button is just a "+".
          aria-label={createButton.label}
        >
          <Plus className="h-4 w-4 md:mr-0.5" />
          <span className="hidden md:inline">{createButton.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={createButton.onClick}>{createButton.label}</DropdownMenuItem>
        {more.map((entry) => (
          <DropdownMenuItem key={entry.label} onClick={entry.onClick}>
            {entry.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EntityList<T extends { id: string }>({
  // Data
  items,
  isLoading,
  error,
  onRetry,

  // Configuration
  columns,
  headerColumns,
  filters: filterConfigs,
  groups,
  maxFilters = 5,

  // Filter logic
  applyFilters,

  // Handlers
  onUpdateItem,
  onDeleteItem,
  onDuplicateItem,

  // Row configuration
  renderRow,
  getRowClassName,

  // Dialog
  dialogComponent,

  // Empty states
  emptyState,
  noResultsState,

  // Create button
  createButton,

  // Additional action buttons
  actionButtons,

  // Left action buttons
  leftActionButtons,
  hideFilter,
  mobileToolbarRow = true,

  // Search
  searchPlaceholder: searchPlaceholderProp,
  searchFields,

  // Controlled-mode props
  searchQuery: searchQueryProp,
  onSearchChange,
  activeFilters: activeFiltersProp,
  onFiltersChange,

  // Pagination
  hasMore,
  isLoadingMore,
  onLoadMore,

  onDisplayedItemsChange,

  // Sorting
  sortState,
  onSort,

  // Styling
  topBarClassName,
  mobileToolbarClassName,
  listClassName,
  hideTopBar,
  emptyStateClassName,
  itemsClassName,
  columnGap,
  stickyOffset = 0,
}: Readonly<EntityListProps<T>>) {
  // The filter and the left-hand buttons render once: in the top bar, or on
  // phones in their own row under the search. Hiding one copy with CSS alone
  // would leave two of each in the page (two open popovers, doubled controls).
  const isMobile = useIsMobile();
  const l = useMeetLabels().entityList;
  const retryLabel = useUiLabels().retry;
  const searchPlaceholder = searchPlaceholderProp ?? l.search;
  const [searchOpen, setSearchOpen] = useState(false);
  const [internalSearchQuery, setInternalSearchQuery] = useState('');
  const [internalActiveFilters, setInternalActiveFilters] = useState<ActiveFilter[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  // The list itself never scrolls; one of its ancestors does. `listScrolls` is
  // whether that is happening, which decides if the last row keeps its divider.
  const [itemsNode, setItemsNode] = useState<HTMLDivElement | null>(null);
  const [listScrolls, setListScrolls] = useState(false);

  const isSearchControlled = onSearchChange !== undefined;
  const isFiltersControlled = onFiltersChange !== undefined;
  const searchQuery = isSearchControlled ? (searchQueryProp ?? '') : internalSearchQuery;
  // Memoised because the `?? []` fallback would otherwise hand a fresh array to
  // the filtering useMemo below on every render.
  const activeFilters = useMemo(
    () => (isFiltersControlled ? (activeFiltersProp ?? []) : internalActiveFilters),
    [isFiltersControlled, activeFiltersProp, internalActiveFilters],
  );
  const setSearchQuery = (q: string) => {
    if (isSearchControlled) onSearchChange!(q);
    else setInternalSearchQuery(q);
  };
  const setActiveFilters = (next: ActiveFilter[] | ((prev: ActiveFilter[]) => ActiveFilter[])) => {
    if (isFiltersControlled) {
      const resolved = typeof next === 'function' ? (next as (prev: ActiveFilter[]) => ActiveFilter[])(activeFilters) : next;
      onFiltersChange!(resolved);
    } else {
      setInternalActiveFilters(next);
    }
  };

  useEffect(() => {
    if (searchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [searchOpen]);

  // Infinite-scroll sentinel — fires `onLoadMore` when the bottom of the list
  // becomes visible. Skipped entirely if `onLoadMore` isn't provided so client-
  // side consumers are unaffected.
  useEffect(() => {
    if (!onLoadMore) return;
    const node = loadMoreSentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !isLoadingMore) {
          onLoadMore();
        }
      },
      { rootMargin: '200px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [onLoadMore, hasMore, isLoadingMore]);

  useEffect(() => {
    if (!itemsNode || typeof ResizeObserver === 'undefined') return;
    const update = () => setListScrolls(hasScrollingAncestor(itemsNode));
    update();
    // Rows coming and going resize the list; the window resizes the scroller.
    const observer = new ResizeObserver(update);
    observer.observe(itemsNode);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [itemsNode]);

  // Row handlers for actions
  const rowHandlers: RowHandlers<T> = useMemo(() => ({
    onEdit: () => {}, // Will be overridden by parent
    onDelete: (id: string) => onDeleteItem?.(id),
    onDuplicate: (item: T) => onDuplicateItem?.(item),
    onUpdate: (id: string, data: Partial<T>) => onUpdateItem?.(id, data),
  }), [onDeleteItem, onDuplicateItem, onUpdateItem]);

  // Filter and search items. In controlled mode the parent has already
  // applied search / filters via the server, so we pass items through.
  const filteredItems = useMemo(() => {
    let result = items;

    if (!isSearchControlled && searchQuery && searchFields && searchFields.length > 0) {
      const query = searchQuery.toLowerCase();
      result = result.filter(item =>
        searchFields.some(field => {
          const value = item[field];
          return value && asText(value).toLowerCase().includes(query);
        })
      );
    }

    if (!isFiltersControlled && applyFilters && activeFilters.length > 0) {
      result = applyFilters(result, activeFilters);
    }

    return result;
  }, [items, searchQuery, searchFields, activeFilters, applyFilters, isSearchControlled, isFiltersControlled]);

  // Group items if groups are configured
  const groupedItems = useMemo((): Array<Omit<GroupConfig<T>, 'filter'> & { items: T[] }> => {
    if (!groups || groups.length === 0) {
      return [{ id: 'all', label: '', items: filteredItems, sortOrder: 0 }];
    }

    const sorted = [...groups].sort((a, b) => a.sortOrder - b.sortOrder);
    const result: Array<Omit<GroupConfig<T>, 'filter'> & { items: T[] }> = [];

    for (const group of sorted) {
      const groupItems = filteredItems.filter(group.filter);
      if (groupItems.length > 0 || group.showWhenEmpty) {
        result.push({
          id: group.id,
          label: group.label,
          sortOrder: group.sortOrder,
          rightContent: group.rightContent,
          leadingContent: group.leadingContent,
          emptyContent: group.emptyContent,
          footer: group.footer,
          renderItems: group.renderItems,
          collapsed: group.collapsed,
          onToggleCollapsed: group.onToggleCollapsed,
          items: groupItems,
        });
      }
    }

    return result;
  }, [filteredItems, groups]);

  useEffect(() => {
    onDisplayedItemsChange?.(groupedItems.flatMap((g) => g.items));
  }, [groupedItems, onDisplayedItemsChange]);

  // A search or filter is narrowing the list. With server-side (controlled)
  // search/filters `items` is already the narrowed set, so an empty list under
  // an active query is "no results", not "nothing created yet".
  const hasActiveQuery =
    searchQuery.trim() !== '' ||
    activeFilters.some((f) => f.operator !== '' && f.value !== '');
  const hasNoResults =
    (items.length > 0 || (hasActiveQuery && !!noResultsState)) && filteredItems.length === 0;
  // Keep the desktop search box open while a query is active, otherwise the list
  // stays filtered with no visible reason (e.g. after a re-render resets state).
  const searchVisible = searchOpen || searchQuery !== '';

  // Clear all filters
  const clearFilters = () => {
    setSearchQuery('');
    setSearchOpen(false);
    setActiveFilters([]);
  };

  const hasColumnHeadings = !!(headerColumns || columns);

  // Render group header
  const renderGroupHeader = (
    label: string,
    count: number,
    rightContent?: React.ReactNode,
    leadingContent?: React.ReactNode,
    fold?: { collapsed: boolean; onToggle: () => void },
  ) => (
    <div
      className={cn(
        'flex items-center gap-2 px-3 md:px-4 h-8 bg-background border-b border-border/70 sticky top-(--list-top) z-[9]',
        // Under the column headings, which phones and lists without columns don't have.
        hasColumnHeadings && 'md:top-[calc(35px+var(--list-top))] @max-md/list:top-(--list-top)',
      )}
      style={{ '--list-top': `${stickyOffset}px` } as React.CSSProperties}
    >
      <div className="absolute inset-0 bg-muted/50 pointer-events-none" />
      {leadingContent && <div className="relative flex items-center">{leadingContent}</div>}
      {fold ? (
        <button
          type="button"
          aria-expanded={!fold.collapsed}
          onClick={fold.onToggle}
          className="relative -ml-1 flex items-center gap-1 rounded text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight aria-hidden className={cn('h-3.5 w-3.5 motion-safe:transition-transform', !fold.collapsed && 'rotate-90')} />
          {label}
        </button>
      ) : (
        <span className="relative text-xs font-medium text-muted-foreground">{label}</span>
      )}
      <span className="relative text-[10px] font-mono text-muted-foreground bg-muted border border-border min-w-[16px] h-[16px] px-1 flex items-center justify-center rounded-[5px] -translate-y-px">
        {/* Rows are still being paged in: the count covers the loaded rows only, so it reads "N+". */}
        <span className="translate-y-[1px]">{hasMore ? `${count}+` : count}</span>
      </span>
      {rightContent && <div className="relative ml-auto flex items-center">{rightContent}</div>}
    </div>
  );

  // A group's rows, or its empty content, inside what the group renders around them.
  const renderGroupItems = (group: (typeof groupedItems)[number]) => {
    const rows = group.items.length === 0
      ? (group.emptyContent ?? null)
      : group.items.map((item) => renderRow ? renderRow(item, rowHandlers) : defaultRenderRow(item));
    const content = itemsClassName ? <div className={itemsClassName}>{rows}</div> : rows;
    return group.renderItems ? group.renderItems(content) : content;
  };

  // Default row actions
  const renderDefaultRowActions = (item: T) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100"
          aria-label={l.rowActions}
        >
          <EllipsisVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); rowHandlers.onEdit(item); }}>
          <Pencil className="mr-0.5 h-4 w-4" />
          {l.edit}
        </DropdownMenuItem>
        {onDuplicateItem && (
          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); rowHandlers.onDuplicate(item); }}>
            <Copy className="mr-0.5 h-4 w-4" />
            {l.duplicate}
          </DropdownMenuItem>
        )}
        {onDeleteItem && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={(e) => { e.stopPropagation(); rowHandlers.onDelete(item.id); }}
              className="text-red-600 hover:!bg-red-50 hover:!text-red-600 dark:text-red-400 dark:hover:!bg-red-950 dark:hover:!text-red-400"
            >
              <Trash2 className="mr-0.5 h-4 w-4 text-red-500" />
              {l.delete}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Default row renderer
  const defaultRenderRow = (item: T) => (
    <div
      key={item.id}
      className={cn(
        "flex items-center gap-4 px-4 py-3 border-b border-border/70 group",
        getRowClassName?.(item)
      )}
    >
      {columns?.map((column) => (
        <div key={column.id} className={column.width}>
          {column.render(item, rowHandlers)}
        </div>
      ))}
      <div className="w-[40px] flex justify-end">
        {renderDefaultRowActions(item)}
      </div>
    </div>
  );

  if (isLoading) {
    // The list's own shape: its toolbar, column headings and rows.
    const columnCount = (headerColumns || columns || []).length;
    return (
      <ScreenSkeleton label={l.loading}>
        {!hideTopBar && <ToolbarSkeleton filters={hideFilter ? 0 : 2} create={false} />}
        <TableSkeleton
          columns={Math.min(Math.max(columnCount - 1, 0), 5)}
          header={columnCount > 0}
          rowActions
        />
      </ScreenSkeleton>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertCircle className="h-10 w-10 text-red-500 mb-4" />
        <p className="text-lg font-medium">{l.loadError}</p>
        <p className="text-muted-foreground">{l.loadErrorHint}</p>
        {onRetry && (
          <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetry}>
            {retryLabel}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-background min-w-0 w-full overflow-x-hidden">
      {/* Top Bar */}
      {!hideTopBar && (
      <div className={cn("flex items-center justify-between gap-2 px-3 py-1.5 md:px-4 min-h-[53px] border-b border-border", topBarClassName)}>
        <div className="hidden md:flex items-center gap-2">
          {!isMobile && !hideFilter && filterConfigs.length > 0 && (
            <FilterPills
              filters={activeFilters}
              filterConfigs={filterConfigs}
              maxFilters={maxFilters}
              onFiltersChange={setActiveFilters}
            />
          )}
          {!isMobile && leftActionButtons}
        </div>

        {/* Mobile: search always visible */}
        <div className="md:hidden flex-1 mr-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
            />
          </div>
        </div>

        {/* `min-w-0` while the search is open: in a narrow list (an object
            panel) the box takes the room there is, instead of pushing the
            create button out of view. */}
        <div data-searching={searchVisible} className="flex items-center gap-2 data-[searching=true]:min-w-0">
          {/* Desktop: Search toggle */}
          {searchFields && searchFields.length > 0 && (
            <div data-searching={searchVisible} className="relative hidden md:flex items-center data-[searching=true]:min-w-0">
              <div
                className={cn(
                  "flex items-center transition-all duration-200 ease-out",
                  searchVisible ? "w-48 min-w-0" : "w-8"
                )}
              >
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    "h-8 w-8 p-0 flex-shrink-0 transition-opacity duration-200",
                    searchVisible && "opacity-0 pointer-events-none absolute"
                  )}
                  onClick={() => setSearchOpen(true)}
                  aria-label={searchPlaceholder}
                >
                  <Search className="h-4 w-4" />
                </Button>
                <div className={cn(
                  "relative transition-all duration-200 ease-out",
                  searchVisible ? "opacity-100 w-48 min-w-0" : "opacity-0 w-0 pointer-events-none"
                )}>
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onBlur={() => !searchQuery && setSearchOpen(false)}
                    className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {actionButtons}

          {/* Create button */}
          {createButton ? <CreateButton createButton={createButton} /> : null}
        </div>
      </div>
      )}

      {/* Mobile: the filter and the left-hand buttons (a view switch, a period)
          get their own row under the search, instead of disappearing below md.
          It scrolls sideways when they don't fit. */}
      {isMobile && mobileToolbarRow && !hideTopBar && ((!hideFilter && filterConfigs.length > 0) || leftActionButtons) && (
        <div
          className={cn(
            'md:hidden flex items-center gap-2 overflow-x-auto px-3 py-2 border-b border-border [&>*]:shrink-0',
            mobileToolbarClassName,
          )}
        >
          {!hideFilter && filterConfigs.length > 0 && (
            <FilterPills
              filters={activeFilters}
              filterConfigs={filterConfigs}
              maxFilters={maxFilters}
              onFiltersChange={setActiveFilters}
            />
          )}
          {leftActionButtons}
        </div>
      )}

      <ListFrame className={listClassName}>
        {/* Table Header - hidden on mobile, and in a list that is a phone's width because panels
            are open beside it (a `@container/list` wrapper) */}
        {hasColumnHeadings && (
          <div className={cn("hidden md:flex @max-md/list:hidden items-center px-4 h-[35px] border-b border-border/70 sticky bg-background z-10", columnGap ?? 'gap-4')} style={{ top: stickyOffset }}>
            {(headerColumns || columns || []).map((column) => {
              const isSortable = 'sortable' in column && column.sortable && onSort;
              const isActive = sortState?.columnId === column.id;
              let headerClassName: string | undefined;
              if ('className' in column) {
                headerClassName = column.className;
              } else if ('headerClassName' in column) {
                headerClassName = column.headerClassName;
              }
              let sortIcon = <ArrowUpDown className="h-3 w-3 opacity-0 group-hover/header:opacity-100" />;
              if (isActive) {
                sortIcon = sortState.direction === 'asc'
                  ? <ArrowUp className="h-3 w-3" />
                  : <ArrowDown className="h-3 w-3" />;
              }
              return (
                <div key={column.id} className={cn(column.width, headerClassName)}>
                  {isSortable ? (
                    <button
                      type="button"
                      onClick={() => onSort(column.id)}
                      className={cn(
                        "flex items-center gap-1 text-xs font-medium cursor-pointer select-none hover:text-foreground transition-colors",
                        isActive ? "text-foreground" : "text-muted-foreground"
                      )}
                    >
                      {column.header}
                      {sortIcon}
                    </button>
                  ) : (
                    // A block, so its line is as high in a plain cell as in a flex one and all titles share a baseline.
                    <span className="block text-xs font-medium text-muted-foreground">
                      {column.header}
                    </span>
                  )}
                </div>
              );
            })}
            <div className="w-[40px]"></div>
          </div>
        )}

        {/* Grouped Items */}
        <div ref={setItemsNode}>
          {groupedItems.map((group, groupIndex) => (
            <div
              key={group.id}
              // A list that scrolls ends at the bottom edge of its page, where a
              // divider under the very last row is one line too many; a short
              // list keeps it to close itself off. Transparent rather than
              // removed, so the list's height (and the check above) is unchanged.
              className={cn(
                listScrolls &&
                  groupIndex === groupedItems.length - 1 &&
                  '[&>:last-child]:!border-b-transparent',
              )}
            >
              {group.label &&
                renderGroupHeader(
                  group.label,
                  group.items.length,
                  group.rightContent,
                  group.leadingContent,
                  group.onToggleCollapsed ? { collapsed: !!group.collapsed, onToggle: group.onToggleCollapsed } : undefined,
                )}
              {group.collapsed ? null : (
                <>
                  {renderGroupItems(group)}
                  {group.footer}
                </>
              )}
            </div>
          ))}

          {/* Infinite-scroll sentinel — only present when controlled pagination is wired up.
              Padding is applied only while loading so the (otherwise empty) sentinel
              doesn't leave dead space below the last row once everything is loaded. */}
          {onLoadMore && items.length > 0 && (
            <div ref={loadMoreSentinelRef} className={cn("flex items-center justify-center", isLoadingMore && "py-4")}>
              {isLoadingMore && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>
          )}

          {/* No search results state */}
          {hasNoResults && noResultsState && (
            // Sized like the empty state below: a page that shrinks that one (a list under a strip) means this too.
            <div className={cn("flex flex-col items-center justify-center text-center min-h-[calc(100dvh-260px)]", emptyStateClassName)}>
              <div className="relative mb-5">
                <div className="relative py-3">
                  <div className="flex gap-2 mb-2">
                    <div className="w-10 h-7 border border-dashed border-border rounded-md" />
                    <div className="w-16 h-7 border border-dashed border-border rounded-md" />
                  </div>
                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full border border-border bg-background flex items-center justify-center z-10">
                    {noResultsState.icon || <XCircle className="w-4 h-4 text-gray-400" />}
                  </div>
                  <div className="flex gap-2">
                    <div className="w-14 h-7 border border-dashed border-border rounded-md" />
                    <div className="w-11 h-7 border border-dashed border-border rounded-md" />
                  </div>
                </div>
              </div>
              <h3 className="text-sm font-medium text-foreground mb-1">{noResultsState.title}</h3>
              <p className="text-sm text-muted-foreground mb-4">{noResultsState.description}</p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  {noResultsState.clearLabel ?? l.clearFilter}
                </Button>
                {noResultsState.action && (
                  <Button variant="outline" size="sm" onClick={noResultsState.action.onClick}>
                    {noResultsState.action.label}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Empty state */}
          {items.length === 0 && emptyState && !hasNoResults && (
            <div className={cn("flex flex-col items-center justify-center text-center px-6 min-h-[calc(100dvh-260px)]", emptyStateClassName)}>
              {/* A bare icon gets room above the title; an illustration brings its own. */}
              {emptyState.icon && <div className="contents [&>svg]:mb-3">{emptyState.icon}</div>}
              <h3 className="text-[15px] font-semibold text-foreground mb-1.5">{emptyState.title}</h3>
              {/* `overflow-wrap:anywhere`: a long unbreakable token (an email address,
                  a URL) must wrap inside the column instead of being clipped by it. */}
              <p className="text-sm text-muted-foreground mb-5 max-w-[320px] leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">{emptyState.description}</p>
              {(emptyState.action || emptyState.secondaryAction) && (
                <div className="flex items-center gap-2">
                  {emptyState.action && (
                    <Button
                      size="sm"
                      className="bg-primary text-primary-foreground hover:bg-primary/90"
                      onClick={emptyState.action.onClick}
                    >
                      {emptyState.action.icon ?? <Plus className="h-4 w-4 mr-0.5" />}
                      <span>{emptyState.action.label}</span>
                    </Button>
                  )}
                  {emptyState.secondaryAction && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={emptyState.secondaryAction.onClick}
                    >
                      <span>{emptyState.secondaryAction.label}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </ListFrame>

      {/* Dialog */}
      {dialogComponent}
    </div>
  );
}
