import type { ComponentType, ReactNode } from 'react';
import type { ActiveFilter, FilterConfig } from '../entity-list/types';
import type { FilterPillsLabels } from '../entity-list/filter-pills';

export type FieldType =
  | 'checkbox'
  | 'text'
  | 'number'
  | 'email'
  | 'phone'
  | 'single-select'
  | 'multi-select'
  | 'currency'
  | 'date'
  | 'url'
  | 'percent'
  | 'rating';

export interface StatusStyle {
  label: string;
  /** Inline CSS color for text; without it the pill takes the secondary colours. */
  color?: string;
  /** Inline CSS background. */
  bg?: string;
}

export interface GridColumnDef<TEntity> {
  id: string;
  name: string;
  type: FieldType;
  width: number;
  icon?: ComponentType<{ className?: string }>;
  visible?: boolean;
  editable?: boolean;
  sortable?: boolean;
  options?: string[];
  selectConfig?: Record<string, StatusStyle>;
  getValue: (entity: TEntity) => unknown;
  setValue?: (entity: TEntity, value: unknown) => Record<string, unknown>;
  render?: (entity: TEntity, value: unknown) => ReactNode;
}

export interface EntityGridConfig<TEntity> {
  entityName: string;
  entityNamePlural: string;
  columns: GridColumnDef<TEntity>[];
  getEntityId: (entity: TEntity) => string;
  getEntityName: (entity: TEntity) => string;
  /**
   * The record's picture for the first column, as WeldCRM shows people. With it
   * (or `showAvatar`) the first column shows an avatar, initials when no picture.
   */
  getEntityAvatar?: (entity: TEntity) => string | null | undefined;
  showAvatar?: boolean;
  /** The Sort button in the toolbar; on by default when a column sorts. */
  enableSort?: boolean;
  enableInlineEditing?: boolean;
  enableRowSelection?: boolean;
  enableExport?: boolean;
  showRowNumbers?: boolean;
}

export interface EntityGridActions<TEntity> {
  onUpdateEntity: (
    id: string,
    updates: Record<string, unknown>,
  ) => Promise<{ success: boolean; error?: string }>;
  onDeleteEntity?: (id: string) => Promise<{ success: boolean; error?: string }>;
  onBulkDelete?: (ids: string[]) => Promise<void>;
  onRowClick?: (entity: TEntity) => void;
  onCreateEntity?: () => void;
  /** When omitted and enableExport is true, built-in CSV export is used. */
  onExportCSV?: () => Promise<void>;
}

export interface EntityGridLabels {
  newEntity?: string;
  search?: string;
  export?: string;
  sort?: string;
  sortAscending?: string;
  sortDescending?: string;
  clearSort?: string;
  selectAll?: string;
  /** The checkbox name for one row, from the record's name. */
  selectRow?: (name: string) => string;
  selected?: string;
  delete?: string;
  clearSelection?: string;
  noResults?: string;
  loading?: string;
}

export interface EntityGridProps<TEntity> {
  config: EntityGridConfig<TEntity>;
  actions: EntityGridActions<TEntity>;
  entities: TEntity[];
  isLoading?: boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  /**
   * When true, `searchValue` is display-only and entities are not filtered
   * client-side (server/owner already filtered the list).
   */
  serverSearch?: boolean;
  labels?: EntityGridLabels;
  hideToolbar?: boolean;
  /** Extra controls at the left of the toolbar, after Sort and Filter. */
  toolbarActions?: ReactNode;
  /** Filters the toolbar offers; the app filters `entities` by `activeFilters`. */
  filterConfigs?: FilterConfig[];
  activeFilters?: ActiveFilter[];
  onFiltersChange?: (filters: ActiveFilter[]) => void;
  filterLabels?: Partial<FilterPillsLabels>;
  /** Shown instead of the table while there are no records at all. */
  emptyState?: ReactNode;
  /** The record whose panel is open; its name cell is outlined. */
  activeEntityId?: string | null;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
}

export interface GridSortConfig {
  field: string | null;
  direction: 'asc' | 'desc' | null;
}

export interface EditingCell {
  rowId: string;
  fieldId: string;
}
