
import { ReactNode } from 'react';

// Column definition for the entity list
export interface ColumnDef<T> {
  id: string;
  header: string;
  width: string; // e.g., 'w-[150px]', 'flex-1'
  accessorKey?: keyof T;
  render: (item: T, handlers: RowHandlers<T>) => ReactNode;
  headerClassName?: string;
}

// Filter configuration
export interface FilterConfig {
  field: string;
  label: string;
  options: FilterOption[];
  filterType?: 'select' | 'text' | 'number' | 'date' | 'boolean';
  /**
   * The operators this field offers, a subset of its type's (e.g. only `is`
   * for a value the backend can only include, never exclude). With a single
   * operator the pill skips the condition step and opens the value picker.
   */
  operators?: string[];
  searchable?: boolean;
  /**
   * For options that come from the server a page at a time: called with the
   * text typed in the search box (`''` when the picker closes), and `options`
   * are shown as given instead of being filtered here. Pass `getDisplayValue`
   * too, as the picked option may not be among the next ones.
   */
  onSearchChange?: (query: string) => void;
  /** With `onSearchChange`: the next options are on their way. */
  isSearching?: boolean;
  getDisplayValue?: (value: string) => string;
}

export interface FilterOption {
  value: string;
  label: string;
}

// Active filter state
export interface ActiveFilter {
  id: string;
  field: string;
  operator: string;
  value: string;
}

// Group configuration for organizing items
export interface GroupConfig<T> {
  id: string;
  label: string;
  filter: (item: T) => boolean;
  sortOrder: number;
  /** Optional content rendered on the right side of the group header. */
  rightContent?: ReactNode;
  /** Optional content rendered on the left side of the group header, before the label. */
  leadingContent?: ReactNode;
  /** Keep the group (its header and `emptyContent`) when no item falls in it. */
  showWhenEmpty?: boolean;
  /** Shown under the header while the group has no items (with `showWhenEmpty`). */
  emptyContent?: ReactNode;
  /** Shown under the group's rows, such as an add-item row. */
  footer?: ReactNode;
  /** Renders the group's rows (or its `emptyContent`) inside something, such as a drop target. */
  renderItems?: (content: ReactNode) => ReactNode;
  /**
   * With this, the group's name in its header row is a button with a chevron
   * that folds the group (only the header row shows) and unfolds it again.
   */
  onToggleCollapsed?: () => void;
  /** Folded: the group shows its header row only. */
  collapsed?: boolean;
}

// Handlers passed to row renderers
export interface RowHandlers<T> {
  onEdit: (item: T) => void;
  onDelete: (id: string) => void;
  onDuplicate: (item: T) => void;
  onUpdate: (id: string, data: Partial<T>) => void;
}

// Sort state
export interface SortState {
  columnId: string;
  direction: 'asc' | 'desc';
}

// Header column definition (simpler than full column)
export interface HeaderColumn {
  id: string;
  header: string;
  width: string;
  className?: string;
  sortable?: boolean;
}

// Props for the main EntityList component
export interface EntityListProps<T extends { id: string }> {
  // Data
  items: T[];
  isLoading: boolean;
  error?: Error | null;
  /** Adds a "Try again" button to the failed-to-load message. */
  onRetry?: () => void;

  // Configuration
  columns?: ColumnDef<T>[];
  headerColumns?: HeaderColumn[];
  filters: FilterConfig[];
  groups?: GroupConfig<T>[];
  maxFilters?: number;

  // Filter logic - custom filter function that applies active filters to items
  applyFilters?: (items: T[], activeFilters: ActiveFilter[]) => T[];

  // Handlers
  onCreateItem?: (data: Partial<T>) => void;
  onUpdateItem?: (id: string, data: Partial<T>) => void;
  onDeleteItem?: (id: string) => void;
  onDuplicateItem?: (item: T) => void;

  // Row configuration
  renderRow?: (item: T, handlers: RowHandlers<T>) => ReactNode;
  getRowClassName?: (item: T) => string;

  // Actions menu per row
  renderRowActions?: (item: T, handlers: RowHandlers<T>) => ReactNode;

  // Dialog
  dialogComponent?: ReactNode;

  // Empty states
  emptyState?: {
    icon?: ReactNode;
    title: string;
    description: string;
    action?: {
      label: string;
      onClick: () => void;
      /** Shown before the label instead of the plus, for an action that makes nothing new (a scan, an import). */
      icon?: ReactNode;
    };
    secondaryAction?: {
      label: string;
      onClick: () => void;
    };
  };
  noResultsState?: {
    icon?: ReactNode;
    title: string;
    description: string;
    /** The clear button's label ("Clear filter" when left out). */
    clearLabel?: string;
    /** A second button beside "Clear filter" (a Retry when the next page failed to load). */
    action?: { label: string; onClick: () => void };
  };

  // Create button
  createButton?: {
    label: string;
    onClick: () => void;
    /**
     * More things to create (a credit note next to an invoice): the button then opens a menu with
     * `label` first and these after it.
     */
    more?: Array<{ label: string; onClick: () => void }>;
  };

  // Additional action buttons (rendered before create button, on the right side)
  actionButtons?: ReactNode;

  // Action buttons rendered on the left side (next to filter pills)
  leftActionButtons?: ReactNode;

  // Leaves out the built-in Filter button and pills, for a list that brings
  // its own filter control in `leftActionButtons`.
  hideFilter?: boolean;

  /**
   * On phones the filter and `leftActionButtons` get a row of their own under
   * the search. Set false for a list that already shows its own phone
   * controls (a filter menu, a folder picker), so they don't show twice.
   */
  mobileToolbarRow?: boolean;

  // Search
  searchPlaceholder?: string;
  searchFields?: (keyof T)[];

  // Controlled-mode props (server-side filtering / search). When supplied,
  // EntityList stops doing the matching work locally and just plumbs the
  // current state up to the parent. Pages that omit these keep working with
  // the existing client-side `applyFilters` + `searchFields` behavior.
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  activeFilters?: ActiveFilter[];
  onFiltersChange?: (filters: ActiveFilter[]) => void;

  // Pagination / infinite scroll. Only kicks in if `onLoadMore` is supplied.
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;

  /**
   * Called with the rows as displayed (after local search, filters and
   * grouping, in group order) whenever they change. Lets the caller step
   * through them, e.g. previous / next in a detail panel.
   */
  onDisplayedItemsChange?: (items: readonly T[]) => void;

  // Sorting
  sortState?: SortState | null;
  onSort?: (columnId: string) => void;

  // Styling
  topBarClassName?: string;
  /** Classes of the phone row with the filter and `leftActionButtons`; it scrolls sideways unless these make it wrap. */
  mobileToolbarClassName?: string;
  /**
   * Wraps the column header and the rows in a box with these classes, e.g. a
   * border for a list that sits on a page rather than filling a panel. The
   * last row's divider tucks under the box's bottom edge.
   */
  listClassName?: string;
  hideTopBar?: boolean;
  /** Classes for the empty and no-results states, which otherwise fill the page's height. */
  emptyStateClassName?: string;
  itemsClassName?: string;
  columnGap?: string;
  stickyOffset?: number;
}

// Props for the FilterPills component
export interface FilterPillsProps {
  filters: ActiveFilter[];
  filterConfigs: FilterConfig[];
  maxFilters: number;
  onAddFilter: (field: string) => void;
  onRemoveFilter: (index: number) => void;
  onUpdateFilterOperator: (index: number, operator: string) => void;
  onUpdateFilterValue: (index: number, value: string) => void;
}
