import type { StatusNoun } from '@/components/desktop/desktop-status-bar';
import { LucideIcon } from 'lucide-react';
import type { ObjectPanelListNavigation } from '@/components/object-panel/use-object-panel-navigation';

// Field types supported by the grid
export type FieldType =
  | 'checkbox'
  | 'star'
  | 'text'
  | 'number'
  | 'email'
  | 'phone'
  | 'single-select'
  | 'multi-select'
  | 'currency'
  | 'date'
  | 'url'
  | 'location'
  | 'company'
  | 'percent'
  | 'rating'
  | 'member';

// Status/badge styling configuration
export interface StatusStyle {
  label: string;
  color: string; // e.g., 'text-emerald-700 dark:text-emerald-400'
  bg: string; // e.g., 'bg-emerald-50 dark:bg-emerald-950'
}

// Column definition for the grid
export interface GridColumnDef<TEntity> {
  id: string;
  name: string;
  type: FieldType;
  width: number;
  icon?: LucideIcon;
  iconUrl?: string; // Image URL for provider logo (takes precedence over icon)
  visible?: boolean;
  editable?: boolean;
  sortable?: boolean;
  isCustom?: boolean;
  isEnrichField?: boolean; // Marks this as an enrichment column
  creditCost?: number; // Credit cost for enrichment columns
  options?: string[]; // For select fields
  selectConfig?: Record<string, StatusStyle>; // For styled select fields
  allowCreateOption?: boolean; // multi-select: let the user add a new value by typing it (free-form tags)
  allowClear?: boolean; // single-select: offer "Clear" to empty an optional field
  /**
   * Lists this column under another column's entry in the Add-column menu
   * (a sub-attribute, e.g. Team → Email addresses) instead of at the top
   * level. The parent shows how many of its sub-attributes can be added.
   */
  menuParentId?: string;
  /**
   * `location` columns that hold one part of a location (a City, State or
   * Country column): the Mapbox search is narrowed to that kind of place and
   * typed text is that part alone. The value is the part's text.
   */
  locationPart?: 'city' | 'state' | 'country';
  /**
   * Deletes what the column shows (a custom field's attribute), after the
   * caller confirms it. Without it, "Delete column" only removes a column
   * that lives in the grid alone; a column backed by stored data is hidden.
   */
  onDelete?: () => void;
  /** `number` / `currency` columns: the lowest and highest value the editor accepts. */
  min?: number;
  max?: number;
  /** `rating` columns: how many stars there are (defaults to 5). */
  maxRating?: number;
  /** `currency` columns: the ISO code to format the value in (defaults to "$"). */
  getCurrency?: (entity: TEntity) => string | null | undefined;
  favoriteField?: string; // Entity field name for star toggle (used in company columns)
  // Get the value from the entity for this column
  getValue: (entity: TEntity) => unknown;
  // Set the value - returns the partial update to apply
  setValue?: (entity: TEntity, value: unknown) => Record<string, unknown>;
  /**
   * Value used by the footer's Calculate menu instead of `getValue`, for a
   * column whose storage shape doesn't match its calculation semantics
   * (e.g. `employeeCount` is free text — "42" or "11-50" — but a count
   * should still be summable/averageable when it parses to a plain
   * number). Falls back to `getValue` when omitted.
   */
  getCalcValue?: (entity: TEntity) => unknown;
  /**
   * Field type the Calculate menu uses to decide which aggregations to
   * offer (sum/average only show for 'number' | 'currency' | 'percent').
   * Defaults to `type`. Set this when `type` drives the cell's editor/
   * display (e.g. 'text', to keep editing free-form) but the values should
   * still be treated numerically for aggregation.
   */
  calcFieldType?: FieldType;
  // Custom render function (optional)
  render?: (entity: TEntity, value: unknown) => React.ReactNode;
  // Callback to enrich all visible entities for this column
  onEnrichAll?: (entities: TEntity[]) => void;
  // Extra actions appended to this column's header menu (e.g. edit/delete an
  // enrichment column). Rendered below the built-in move/hide items.
  headerMenuItems?: Array<{
    label: string;
    icon?: LucideIcon;
    onSelect: () => void;
    destructive?: boolean;
  }>;
}

// Configuration for the entire grid
export interface EntityGridConfig<TEntity> {
  entityName: string; // e.g., 'Customer'
  gridViewName?: string; // Override for grid view persistence key (defaults to entityName.toLowerCase())
  entityNamePlural: string; // e.g., 'Customers'
  /** What the desktop app's status bar counts ("10 people"); "items" when left out. */
  statusNoun?: StatusNoun;
  /**
   * Empty-state title and hint, for a grid that only ever lists some of its
   * entities (e.g. people with a phone number), where "No people yet" would be
   * wrong. Default: the generic "No {entities} yet".
   */
  emptyTitle?: string;
  emptyHint?: string;
  /** Label of the toolbar's create button. Default: "New {entityName}" in English only, so pass a translated one. */
  createButtonLabel?: string;
  /** Placeholder of the toolbar's search box. Default: "Search {entityNamePlural}..." in English only, so pass a translated one. */
  searchPlaceholder?: string;
  columns: GridColumnDef<TEntity>[];
  getEntityId: (entity: TEntity) => string;
  getEntityName: (entity: TEntity) => string;
  getEntityInitials?: (entity: TEntity) => string;
  getEntityAvatar?: (entity: TEntity) => string | undefined;
  statusField?: string; // Field ID for status display
  statusConfig?: Record<string, StatusStyle>;
  allowCustomColumns?: boolean;
  onCreateAttribute?: () => void;
  /** Placeholder for the Add-column search (defaults to "Search attributes..."). */
  searchAttributesPlaceholder?: string;
  availableEnrichFields?: Array<{
    provider: string;
    operation: string;
    name: string;
    logoUrl: string;
    creditCost: number;
  }>;
  onEnableEnrichField?: (provider: string, operation: string) => void;
  initialVisibility?: Record<string, boolean> | null;
  initialColumnWidths?: Record<string, number> | null;
  enableCalculations?: boolean;
  enableInlineEditing?: boolean;
  enableRowSelection?: boolean;
  enableExport?: boolean;
  enableImport?: boolean;
  // Spreadsheet mode: show row numbers & fill viewport with empty rows
  showRowNumbers?: boolean;
  fillViewport?: boolean;
  // Optional: contributes a right-click context menu to the first cell of each
  // row. Receives the row's entity and returns the inner items rendered
  // inside a <ContextMenuContent>.
  renderRowContextMenu?: (entity: TEntity) => React.ReactNode;
}

/** What the grid shows, for an export of the view. */
export interface GridExportView<TEntity> {
  /** The visible columns, in the order shown. */
  columns: GridColumnDef<TEntity>[];
  /** The rows the toolbar's filters let through (the export fetches more rows than the grid holds). */
  filterRows: (rows: TEntity[]) => TEntity[];
  /** The columns those filters are on. */
  filterFields: string[];
}

// Actions that the grid can perform
export interface EntityGridActions<TEntity> {
  onUpdateEntity: (id: string, updates: Record<string, unknown>) => Promise<{ success: boolean; error?: string }>;
  onDeleteEntity: (id: string) => Promise<{ success: boolean; error?: string }>;
  onBulkDelete?: (ids: string[]) => Promise<void>;
  /** What else to say before deleting these rows, such as what they leave behind; null for nothing. */
  describeBulkDelete?: (ids: string[]) => Promise<string | null>;
  onBulkStatusUpdate?: (ids: string[], status: string) => Promise<void>;
  /** Exports the rows and columns of `view`, what the grid shows. */
  onExportCSV?: (view: GridExportView<TEntity>) => Promise<void>;
  onExportExcel?: (view: GridExportView<TEntity>) => Promise<void>;
  onImport?: () => void;
  onRowClick?: (entity: TEntity) => void;
  onAddToList?: (ids: string[], listId: string) => Promise<void>;
  onSendEmail?: (ids: string[]) => void;
  onBulkEdit?: (ids: string[], clearSelection: () => void) => void;
  onCreateEntity?: () => void;
  // Extra, module-specific bulk actions shown in the selection bar (e.g. a
  // "Move to CRM" convert action). Each receives the selected ids and a
  // clear-selection callback.
  bulkActions?: Array<{
    id: string;
    label: string;
    icon?: LucideIcon;
    onAction: (ids: string[], clearSelection: () => void) => void | Promise<void>;
  }>;
}

// Pagination information
export interface GridPaginationState {
  page: number;
  pageSize: number;
  totalCount?: number;
  total?: number;
  totalPages: number;
  hasMore?: boolean;
}

// Sort configuration
export interface GridSortConfig {
  field: string | null;
  direction: 'asc' | 'desc' | null;
}

// Filter configuration
export interface GridFilter {
  id: string;
  field: string;
  /**
   * `not_equals` and `in` ("is any of", with a `string[]` value) are the
   * select-column operators; the rest apply to any column.
   */
  operator:
    | 'contains'
    | 'equals'
    | 'not_equals'
    | 'in'
    | 'starts_with'
    | 'is_empty'
    | 'is_not_empty'
    | 'gt'
    | 'lt'
    | 'gte'
    | 'lte';
  value: unknown;
}

// Calculation types
export type CalculationType =
  | 'count'
  | 'count_empty'
  | 'count_not_empty'
  | 'count_unique'
  | 'count_duplicates'
  | 'percent_empty'
  | 'percent_not_empty'
  | 'percent_unique'
  | 'sum'
  | 'average'
  | 'median'
  | 'min'
  | 'max'
  | 'range'
  | 'checked'
  | 'unchecked'
  | 'percent_checked'
  | 'percent_unchecked'
  | 'earliest'
  | 'latest'
  | 'date_range';

// Calculation option
export interface CalculationOption {
  value: CalculationType;
  label: string;
  icon: LucideIcon;
}

// Cell editing state
export interface EditingCell {
  rowId: string;
  fieldId: string;
}

// Open popover state
export interface OpenPopover {
  rowId: string;
  fieldId: string;
}

// Grid state
export interface GridState<TEntity> {
  // Column state
  columns: GridColumnDef<TEntity>[];
  columnWidths: Record<string, number>;

  // Selection state
  selectedRows: Set<string>;

  // Editing state
  editingCell: EditingCell | null;
  editValue: unknown;
  openPopover: OpenPopover | null;

  // Sort and filter state
  sortConfig: GridSortConfig;
  filters: GridFilter[];

  // Calculation state
  fieldCalculations: Record<string, CalculationType>;

  // Custom field data (for custom columns)
  customFieldData: Record<string, Record<string, unknown>>;

  // Optimistic updates
  optimisticUpdates: Record<string, Partial<TEntity>>;

  // Loading states
  isExporting: boolean;
  isDeleting: boolean;
}

// Grid context value
export interface GridContextValue<TEntity> {
  // Configuration
  config: EntityGridConfig<TEntity>;
  actions: EntityGridActions<TEntity>;

  // State
  state: GridState<TEntity>;

  // Data
  entities: TEntity[];
  filteredEntities: TEntity[];
  pagination?: GridPaginationState;

  // State setters
  setColumns: (columns: GridColumnDef<TEntity>[]) => void;
  setColumnWidths: (widths: Record<string, number>) => void;
  setSelectedRows: (selected: Set<string>) => void;
  setEditingCell: (cell: EditingCell | null) => void;
  setEditValue: (value: unknown) => void;
  setOpenPopover: (popover: OpenPopover | null) => void;
  setSortConfig: (config: GridSortConfig) => void;
  setFilters: (filters: GridFilter[]) => void;
  setFieldCalculations: (calculations: Record<string, CalculationType>) => void;
  setCustomFieldData: (data: Record<string, Record<string, unknown>>) => void;
  setOptimisticUpdates: (updates: Record<string, Partial<TEntity>>) => void;
  setIsExporting: (exporting: boolean) => void;
  setIsDeleting: (deleting: boolean) => void;

  // Helper functions
  getVisibleColumns: () => GridColumnDef<TEntity>[];
  getEntityWithOptimisticUpdates: (entity: TEntity) => TEntity;
  updateEntityField: (entityId: string, fieldId: string, value: unknown) => Promise<void>;
  updateCustomFieldValue: (entityId: string, fieldId: string, value: unknown) => void;
  getCustomFieldValue: (entityId: string, fieldId: string) => unknown;
  addColumn: (type: FieldType, name: string, icon: LucideIcon) => void;
  showColumn: (fieldId: string) => void;
  deleteColumn: (fieldId: string) => void;
  handleSort: (fieldId: string, direction: 'asc' | 'desc') => void;
  clearSort: () => void;
  handleHideColumn: (fieldId: string) => void;
  handleMoveColumn: (fieldId: string, direction: 'left' | 'right') => void;
  handleColumnResize: (fieldId: string, width: number) => void;
  calculateTableWidth: () => number;
  getCalculationResult: (fieldId: string, fieldType: FieldType, calculationType: CalculationType) => string;
}

/** The parts of the grid config that rows and cells read. */
export type GridRowConfig<TEntity> = Pick<
  EntityGridConfig<TEntity>,
  | 'getEntityId'
  | 'getEntityName'
  | 'getEntityInitials'
  | 'getEntityAvatar'
  | 'renderRowContextMenu'
  | 'enableRowSelection'
  | 'enableInlineEditing'
  | 'fillViewport'
  | 'showRowNumbers'
  | 'allowCustomColumns'
>;

/**
 * What rows and cells take from the grid. Kept apart from GridContextValue,
 * which changes on every selection, popover, resize or edit, so that a change
 * only re-renders the rows it concerns: everything here keeps its identity
 * until one of the config fields above changes. A row's own state (selected,
 * open popover, optimistic edits) reaches it as props.
 */
export interface GridRowContextValue<TEntity> {
  config: GridRowConfig<TEntity>;
  setOpenPopover: (popover: OpenPopover | null) => void;
  setRowSelected: (entityId: string, selected: boolean) => void;
  /**
   * A Shift-click on the row's checkbox: gives every row from the last clicked
   * one to this one this row's new state. False when there is no earlier row
   * in the list to start from; the click is then an ordinary toggle.
   */
  selectRowRange: (entityId: string) => boolean;
  /** Shows `patch` on the row right away, saves it, and takes it back when that fails. */
  updateRow: (entityId: string, patch: Partial<TEntity>) => Promise<void>;
  /** `actions.onRowClick`, always the latest one. */
  openRow: (entity: TEntity) => void;
  updateEntityField: (entityId: string, fieldId: string, value: unknown) => Promise<void>;
  updateCustomFieldValue: (entityId: string, fieldId: string, value: unknown) => void;
  getEditValue: () => unknown;
}

// Props for EntityGrid component
export interface EntityGridProps<TEntity> {
  config: EntityGridConfig<TEntity>;
  actions: EntityGridActions<TEntity>;
  entities: TEntity[];
  pagination?: GridPaginationState;
  searchParams?: Record<string, string | undefined>;
  listId?: string;
  listName?: string;
  availableLists?: Array<{ id: string; title: string; color: string }>;
  // Infinite scroll props
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
  // Hide the built-in toolbar (when using a custom external toolbar)
  hideToolbar?: boolean;
  // Hide the toolbar's search-icon button (e.g. when search is owned by an
  // external bar, like WeldData's server-side keyword search).
  hideToolbarSearch?: boolean;
  // Hide the toolbar's Filter button + active filter pills.
  hideToolbarFilter?: boolean;
  // Extra controls rendered in the toolbar, next to the Import/Export button.
  toolbarActions?: React.ReactNode;
  // Remember the sort the user picks (per grid, in this browser) so the page
  // can restore it next time. Pair with `usePersistedGridSort` on the page.
  persistSort?: boolean;
  // What `actions.onRowClick` opens, so that panel's previous / next arrows
  // step through the rows in the order shown.
  objectPanel?: ObjectPanelListNavigation<TEntity>;
}

// Props for editor components
export interface EditorProps<TValue = unknown> {
  value: TValue;
  /** Controlled-mode change handler. Uncontrolled editors may ignore this. */
  onChange?: (value: TValue) => void;
  /** Called on commit. Uncontrolled editors pass the final value here. */
  onCommit: (finalValue?: TValue) => void;
  onCancel: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}

// Props for select editor
export interface SelectEditorProps extends EditorProps<string | null> {
  options: string[];
  optionConfig?: Record<string, StatusStyle>;
  /** Offer a "Clear" item that sets the value to null (optional fields only). */
  allowClear?: boolean;
}

// Props for multi-select editor
export interface MultiSelectEditorProps extends EditorProps<string[]> {
  options: string[];
  optionConfig?: Record<string, StatusStyle>;
  /** Offer "Create \"<typed>\"" so a value that is not in `options` can be added. */
  allowCreate?: boolean;
}

// Props for location editor. Location is now a free-form string populated via
// Mapbox suggestions (matches the calendar's LocationAutocomplete). The legacy
// `{ city, state, country }` shape is still accepted on read for backward compat
// and is flattened to a string at display time.
type LocationValue =
  | string
  | { city?: string; state?: string; country?: string }
  | null
  | undefined;
export type LocationEditorProps = EditorProps<LocationValue>;

// Props for date editor
export type DateEditorProps = EditorProps<Date | null | undefined>;