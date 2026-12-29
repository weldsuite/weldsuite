/**
 * WeldBooks list wrapper around the shared `EntityList`.
 *
 * EntityList's built-in "columns" row renderer always appends a hard-coded
 * (non-i18n, no-op) Edit dropdown, which doesn't fit WeldBooks' navigate-to-
 * detail lists. This wrapper renders EntityList with a custom row that:
 *   - has the WeldFlow task row's spacing, divider, hover and fixed 53px height,
 *   - is clickable to open the record (when `onRowClick` is given) via a
 *     stretched native button behind the cells,
 *   - shows a trailing row menu (`renderRowMenu`) or, failing that, a chevron
 *     affordance instead of the dead action menu,
 *   - lets interactive cell content (buttons, links, inputs) keep working on its own.
 *
 * Pages pass the same `ColumnDef[]` they'd pass to EntityList and render their
 * cells with `./weldbooks-row-cells`, so every WeldBooks list looks like the
 * task list. Each cell is a vertically centred flex box that truncates.
 */

import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useShiftRangeSelect, type ShiftRangeCheckboxProps } from '@/hooks/use-shift-range-select';
import { RowOverlayButton, ROW_CELL_PASSTHROUGH } from '@/components/shared/row-overlay-button';
import {
  EntityList,
  type ColumnDef,
  type FilterConfig,
  type ActiveFilter,
  type GroupConfig,
  type SortState,
} from '@/components/entity-list';

/** Multi-select for a list: a checkbox per row, "select all" and a bar with the bulk actions. */
export interface WeldbooksListSelection<T> {
  selectedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Selects every selectable row that is shown, or clears the selection. */
  onToggleAll: (checked: boolean) => void;
  /** A row that cannot be selected (an invoice that is already paid) shows no checkbox. Default: every row. */
  isSelectable?: (item: T) => boolean;
  /** The bulk actions, shown in the bar while something is selected. */
  actions?: ReactNode;
}

interface WeldbooksEntityListProps<T extends { id: string }> {
  items: T[];
  isLoading: boolean;
  error?: Error | null;
  /**
   * The query behind `items`. When it failed and there is nothing to show, the list says so and
   * offers to try again: empty books and books that could not be read must not look the same.
   */
  load?: { isError: boolean; refetch: () => unknown };
  columns: ColumnDef<T>[];
  onRowClick?: (item: T) => void;
  /** Accessible name of a row's click target; defaults to "View". */
  getRowLabel?: (item: T) => string;
  /** Extra classes per row (e.g. dimmed when void). */
  getRowClassName?: (item: T) => string;
  /** Trailing per-row menu (three-dot dropdown). Replaces the chevron. */
  renderRowMenu?: (item: T) => ReactNode;

  filters?: FilterConfig[];
  /** Client-side filtering for `filters` (omit when filtering server-side). */
  applyFilters?: (items: T[], activeFilters: ActiveFilter[]) => T[];
  /** Row grouping (e.g. accounts by type, bills by status). Group headers render above each bucket. */
  groups?: GroupConfig<T>[];
  searchPlaceholder?: string;

  // Client-side search (omit when using controlled search).
  searchFields?: (keyof T)[];

  // Controlled (server-side) search + filters.
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  activeFilters?: ActiveFilter[];
  onFiltersChange?: (filters: ActiveFilter[]) => void;

  // Pagination (load more at the end of the list).
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;

  sortState?: SortState | null;
  onSort?: (columnId: string) => void;

  createButton?: { label: string; onClick: () => void; more?: Array<{ label: string; onClick: () => void }> };
  actionButtons?: ReactNode;
  leftActionButtons?: ReactNode;

  emptyState: {
    icon?: ReactNode;
    title: string;
    description: string;
    action?: { label: string; onClick: () => void };
    secondaryAction?: { label: string; onClick: () => void };
  };
  noResultsState?: { icon?: ReactNode; title: string; description: string };
  /** Classes of the empty state's box, e.g. a compact one for a list that shares its page with another. */
  emptyStateClassName?: string;
  /** The toolbar holds more than one line takes on a phone or tablet: let it wrap instead of running off the screen. */
  wrapToolbar?: boolean;
  /** Checkboxes and a bulk-action bar. */
  selection?: WeldbooksListSelection<T>;
}

/** The tri-state of the select-all box. */
function selectAllState(all: boolean, count: number): boolean | 'indeterminate' {
  if (all) return true;
  return count > 0 ? 'indeterminate' : false;
}

/**
 * The bar above a selectable list: "select all", how many are selected (a status message, so a
 * screen reader hears it change), the bulk actions and "Clear".
 */
function SelectionBar<T extends { id: string }>({
  items,
  selection,
}: Readonly<{ items: readonly T[]; selection: WeldbooksListSelection<T> }>) {
  const { t } = useI18n();
  const copy = t.weldbooksSales.selection;
  const selectable = items.filter((item) => selection.isSelectable?.(item) ?? true);
  if (selectable.length === 0 && selection.selectedIds.size === 0) return null;
  const count = selection.selectedIds.size;
  const all = selectable.length > 0 && selectable.every((item) => selection.selectedIds.has(item.id));
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 px-4 py-1.5" data-testid="selection-bar">
      <label className="flex min-h-6 items-center gap-2 text-[13px] text-muted-foreground">
        <Checkbox
          checked={selectAllState(all, count)}
          onCheckedChange={(checked) => selection.onToggleAll(checked === true)}
          aria-label={copy.selectAll}
        />
        {copy.selectAll}
      </label>
      <span role="status" className="text-[13px] font-medium tabular-nums">
        {count > 0 ? copy.selected.replace('{count}', String(count)) : ''}
      </span>
      {count > 0 ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {selection.actions}
          <Button type="button" variant="ghost" size="sm" onClick={() => selection.onToggleAll(false)}>
            {copy.clear}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The leading checkbox column of a selectable list. */
function selectColumn<T extends { id: string }>(
  selection: WeldbooksListSelection<T>,
  rangeProps: (id: string) => ShiftRangeCheckboxProps,
  rowName: (item: T) => string,
  label: string,
): ColumnDef<T> {
  return {
    id: '__select',
    header: '',
    width: 'shrink-0 w-[20px]',
    render: (item) =>
      (selection.isSelectable?.(item) ?? true) ? (
        <Checkbox
          checked={selection.selectedIds.has(item.id)}
          onCheckedChange={() => selection.onToggle(item.id)}
          {...rangeProps(item.id)}
          aria-label={label.replace('{name}', rowName(item))}
        />
      ) : (
        <span className="size-4" aria-hidden />
      ),
  };
}

/** The column header of a WeldBooks list, the same row EntityList draws above its items (not sticky). */
export function WeldbooksListHeader<T>({ columns }: Readonly<{ columns: ColumnDef<T>[] }>) {
  return (
    <div className="hidden h-[35px] items-center gap-4 border-b border-border/70 px-4 md:flex">
      {columns.map((column) => (
        <div key={column.id} className={column.width}>
          <span className="block text-xs font-medium text-muted-foreground">{column.header}</span>
        </div>
      ))}
      <div className="w-[40px]" />
    </div>
  );
}

/**
 * In a list of a phone's width the columns are as wide as what they hold, so the name gets the rest;
 * their fixed widths only line up with the column headings, which such a list does not have.
 */
const NARROW_CELL = '@max-md/list:w-auto @max-md/list:min-w-0';

/**
 * One WeldBooks list row: the WeldFlow task row's spacing, divider, hover and
 * fixed 53px height, a stretched click target when `onRowClick` is given, and
 * a trailing row menu or chevron. `WeldbooksEntityList` draws every row with
 * it; a short list outside a list page (the dashboard) can use it directly.
 */
export function WeldbooksListRow<T extends { id: string }>({
  item,
  columns,
  onRowClick,
  getRowLabel,
  getRowClassName,
  renderRowMenu,
}: Readonly<{
  item: T;
  columns: ColumnDef<T>[];
  onRowClick?: (item: T) => void;
  getRowLabel?: (item: T) => string;
  getRowClassName?: (item: T) => string;
  renderRowMenu?: (item: T) => ReactNode;
}>) {
  const t = useTranslations();
  return (
    <div
      className={cn(
        'group relative flex items-center gap-4 px-4 py-3 border-b border-gray-200/70 dark:border-border',
        onRowClick && 'cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50',
        getRowClassName?.(item),
      )}
    >
      {onRowClick ? (
        <RowOverlayButton label={getRowLabel?.(item) ?? t('common.actions.view')} onClick={() => onRowClick(item)} />
      ) : null}
      {columns.map((column) => (
        <div key={column.id} className={cn('flex min-w-0 items-center overflow-hidden', column.width, NARROW_CELL, onRowClick && ROW_CELL_PASSTHROUGH)}>
          {column.render(item, {
            onEdit: () => {},
            onDelete: () => {},
            onDuplicate: () => {},
            onUpdate: () => {},
          })}
        </div>
      ))}
      {/* h-7 matches the task row's menu button, so rows share its fixed 53px height. */}
      <div className={cn('w-[40px] shrink-0 h-7 flex items-center justify-end', renderRowMenu ? 'relative z-[1] @max-md/list:w-7' : '@max-md/list:hidden')}>
        {renderRowMenu ? renderRowMenu(item) : <RowChevron visible={Boolean(onRowClick)} />}
      </div>
    </div>
  );
}

/** The hover chevron of a clickable row without a row menu. */
function RowChevron({ visible }: Readonly<{ visible: boolean }>) {
  if (!visible) return null;
  return <ChevronRight className="h-4 w-4 text-muted-foreground/50 opacity-0 group-hover:opacity-100" />;
}

export function WeldbooksEntityList<T extends { id: string }>({
  items,
  isLoading,
  error,
  load,
  columns,
  onRowClick,
  getRowLabel,
  getRowClassName,
  renderRowMenu,
  filters = [],
  applyFilters,
  groups,
  searchPlaceholder,
  searchFields,
  searchQuery,
  onSearchChange,
  activeFilters,
  onFiltersChange,
  hasMore,
  isLoadingMore,
  onLoadMore,
  sortState,
  onSort,
  createButton,
  actionButtons,
  leftActionButtons,
  emptyState,
  noResultsState,
  emptyStateClassName,
  wrapToolbar = false,
  selection,
}: Readonly<WeldbooksEntityListProps<T>>) {
  const { t } = useI18n();
  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (id) => selection?.selectedIds.has(id) ?? false,
    setSelected: (ids, selected) => {
      for (const id of ids) {
        if (selection && selection.selectedIds.has(id) !== selected) selection.onToggle(id);
      }
    },
  });
  const shownColumns = selection
    ? [selectColumn(selection, checkboxProps, (item) => getRowLabel?.(item) ?? item.id, t.weldbooksSales.selection.selectRow), ...columns]
    : columns;
  if (load?.isError && !isLoading && items.length === 0) {
    return <ErrorState className="m-4 sm:m-6" onRetry={() => void load.refetch()} />;
  }
  return (
    // Container for the `@…/list` column breakpoints: columns hide by the width the
    // list really has, not the viewport (which stays wide while a panel is open).
    <div className="@container/list min-w-0">
    {selection ? <SelectionBar items={items} selection={selection} /> : null}
    <EntityList<T>
      items={items}
      isLoading={isLoading}
      error={error}
      columns={shownColumns}
      groups={groups}
      filters={filters}
      applyFilters={applyFilters}
      // EntityList only shows its desktop search box when `searchFields` is set, and
      // ignores the fields when search is controlled. Server-searched lists pass a
      // placeholder so their search box shows too.
      searchFields={searchFields ?? (onSearchChange ? (['id'] as (keyof T)[]) : undefined)}
      searchQuery={searchQuery}
      onSearchChange={onSearchChange}
      activeFilters={activeFilters}
      onFiltersChange={onFiltersChange}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      onLoadMore={onLoadMore}
      sortState={sortState}
      onSort={onSort}
      searchPlaceholder={searchPlaceholder}
      createButton={createButton}
      actionButtons={actionButtons}
      leftActionButtons={leftActionButtons}
      emptyState={emptyState}
      noResultsState={noResultsState}
      emptyStateClassName={emptyStateClassName}
      topBarClassName={wrapToolbar ? 'h-auto min-h-[53px] gap-y-2 py-2 md:flex-wrap' : undefined}
      mobileToolbarClassName={wrapToolbar ? 'flex-wrap gap-y-3' : undefined}
      renderRow={(item) => (
        <WeldbooksListRow
          key={item.id}
          item={item}
          columns={shownColumns}
          onRowClick={onRowClick}
          getRowLabel={getRowLabel}
          getRowClassName={getRowClassName}
          renderRowMenu={renderRowMenu}
        />
      )}
    />
    </div>
  );
}
