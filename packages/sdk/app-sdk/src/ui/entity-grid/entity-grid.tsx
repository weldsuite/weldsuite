/**
 * The platform's record grid (WeldCRM People and the other module lists),
 * without its router coupling.
 *
 * Required CSS (shipped in @weldsuite/app-sdk/ui/styles.css):
 * .wui-egrid, .wui-egrid-toolbar*, .wui-egrid-table*, .wui-egrid-row*,
 * .wui-egrid-cell*, .wui-egrid-selection*, .wui-egrid-editor*, .wui-egrid-pill*
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ArrowDown, ArrowUp, Check, Download, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import { cn } from '../cn';
import { Button } from '../button';
import { Avatar } from '../avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../dropdown-menu';
import { FilterPills } from '../entity-list/filter-pills';
import { CheckboxEditor, NumberEditor, SelectEditor, TextEditor } from './editors';
import type {
  EditingCell,
  EntityGridActions,
  EntityGridConfig,
  EntityGridLabels,
  EntityGridProps,
  GridColumnDef,
  GridSortConfig,
  StatusStyle,
} from './types';
import {
  exportEntitiesCsv,
  filterEntities,
  formatDisplayValue,
  nextSort,
  sortEntities,
  toggled,
  without,
} from './utils';
import { asText } from '../../as-text';

const DEFAULT_LABELS = {
  newEntity: 'New',
  search: 'Search',
  export: 'Export CSV',
  sort: 'Sort',
  sortAscending: 'Ascending',
  sortDescending: 'Descending',
  clearSort: 'Clear sort',
  selectAll: 'Select all',
  selected: 'selected',
  delete: 'Delete',
  clearSelection: 'Clear',
  noResults: 'No results',
  loading: 'Loading…',
} as const;

type ResolvedLabels = Record<keyof typeof DEFAULT_LABELS, string> & {
  selectRow: (name: string) => string;
};

function resolveLabels(labels: EntityGridLabels | undefined): ResolvedLabels {
  const merged = { ...DEFAULT_LABELS, ...labels } as ResolvedLabels;
  merged.selectRow = labels?.selectRow ?? ((name: string) => `Select ${name}`);
  return merged;
}

/** The toolbar's filter pills, when the app offers filters. */
function gridFilters(
  configs: EntityGridProps<unknown>['filterConfigs'],
  active: EntityGridProps<unknown>['activeFilters'],
  onChange: EntityGridProps<unknown>['onFiltersChange'],
  labels: EntityGridProps<unknown>['filterLabels'],
) {
  if (!configs?.length || !onChange) return null;
  return (
    <FilterPills filters={active ?? []} filterConfigs={configs} onFiltersChange={onChange} labels={labels} />
  );
}

export function EntityGrid<TEntity>({
  config,
  actions,
  entities,
  isLoading,
  searchValue: controlledSearch,
  onSearchChange,
  searchPlaceholder,
  serverSearch = false,
  labels,
  hideToolbar,
  toolbarActions,
  filterConfigs,
  activeFilters,
  onFiltersChange,
  filterLabels,
  emptyState,
  activeEntityId,
  onLoadMore,
  hasMore,
  isFetchingMore,
}: Readonly<EntityGridProps<TEntity>>) {
  const text = resolveLabels(labels);
  const [internalSearch, setInternalSearch] = useState('');
  const searchValue = controlledSearch ?? internalSearch;
  const setSearchValue = onSearchChange ?? setInternalSearch;

  const [sort, setSort] = useState<GridSortConfig>({ field: null, direction: null });
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [optimistic, setOptimistic] = useState<Record<string, Record<string, unknown>>>({});

  const columns = useMemo(
    () => config.columns.filter((c) => c.visible !== false),
    [config.columns],
  );

  const displayEntities = useMemo(() => {
    let rows = entities;
    if (!serverSearch && searchValue.trim()) {
      rows = filterEntities(rows, columns, searchValue);
    }
    rows = sortEntities(rows, columns, sort);
    return rows;
  }, [entities, columns, searchValue, serverSearch, sort]);

  const getEntityWithOptimistic = useCallback(
    (entity: TEntity): TEntity => {
      const id = config.getEntityId(entity);
      const patch = optimistic[id];
      if (!patch) return entity;
      return { ...entity, ...patch } as TEntity;
    },
    [config, optimistic],
  );

  const cycleSort = (fieldId: string) => setSort((prev) => nextSort(prev, fieldId));

  const toggleRow = (id: string) => setSelectedRows((prev) => toggled(prev, id));

  const toggleAll = () => {
    if (selectedRows.size === displayEntities.length) {
      setSelectedRows(new Set());
      return;
    }
    setSelectedRows(new Set(displayEntities.map((e) => config.getEntityId(e))));
  };

  const commitEdit = async (entity: TEntity, column: GridColumnDef<TEntity>, value: unknown) => {
    const id = config.getEntityId(entity);
    setEditingCell(null);
    if (!column.setValue) return;
    const updates = column.setValue(entity, value);
    setOptimistic((prev) => ({ ...prev, [id]: { ...prev[id], ...updates } }));
    const result = await actions.onUpdateEntity(id, updates);
    if (!result.success) setOptimistic((prev) => without(prev, id));
  };

  const handleExport = async () => {
    if (actions.onExportCSV) {
      await actions.onExportCSV();
      return;
    }
    exportEntitiesCsv(
      displayEntities.map(getEntityWithOptimistic),
      columns,
      `${config.entityNamePlural.toLowerCase().replace(/\s+/g, '-')}.csv`,
    );
  };

  const handleBulkDelete = async () => {
    if (!actions.onBulkDelete || selectedRows.size === 0) return;
    const ids = Array.from(selectedRows);
    await actions.onBulkDelete(ids);
    setSelectedRows(new Set());
  };

  const sentinelRef = useLoadMoreSentinel(onLoadMore, hasMore, isFetchingMore);
  const tableWidth = computeTableWidth(config, columns);
  const showEmptyState = !isLoading && entities.length === 0 && emptyState !== undefined;

  return (
    <div className="wui-egrid" data-testid="entity-grid">
      {hideToolbar ? null : (
        <GridToolbar
          config={config}
          columns={columns}
          actions={actions}
          labels={labels}
          text={text}
          searchValue={searchValue}
          onSearchChange={setSearchValue}
          searchPlaceholder={searchPlaceholder}
          sort={sort}
          onSortChange={setSort}
          filters={gridFilters(filterConfigs, activeFilters, onFiltersChange, filterLabels)}
          toolbarActions={toolbarActions}
          onExport={() => void handleExport()}
        />
      )}

      <div className="wui-egrid-scroll">
        {isLoading ? (
          <div className="wui-egrid-loading">
            <Loader2 className="wui-egrid-icon wui-egrid-icon--spin" aria-hidden />
            {text.loading}
          </div>
        ) : null}
        {showEmptyState ? <div className="wui-egrid-empty-state">{emptyState}</div> : null}
        {isLoading || showEmptyState ? null : (
          <table className="wui-egrid-table" style={{ minWidth: tableWidth }}>
            <GridTableHead
              config={config}
              columns={columns}
              sort={sort}
              onSort={cycleSort}
              text={text}
              allSelected={displayEntities.length > 0 && selectedRows.size === displayEntities.length}
              onToggleAll={toggleAll}
            />
            <tbody>
              {displayEntities.length === 0 ? (
                <GridEmptyRow colSpan={computeColumnSpan(config, columns)} label={text.noResults} />
              ) : (
                displayEntities.map((raw, index) => {
                  const entity = getEntityWithOptimistic(raw);
                  const id = config.getEntityId(entity);
                  return (
                    <GridRow
                      key={id}
                      entity={entity}
                      id={id}
                      index={index}
                      selected={selectedRows.has(id)}
                      active={activeEntityId === id}
                      columns={columns}
                      config={config}
                      text={text}
                      editingCell={editingCell}
                      onRowClick={actions.onRowClick}
                      onToggle={toggleRow}
                      onStartEdit={setEditingCell}
                      onStopEdit={() => setEditingCell(null)}
                      onCommit={(col, next) => void commitEdit(entity, col, next)}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        )}
        {onLoadMore && hasMore ? (
          <div ref={sentinelRef} className="wui-egrid-sentinel">
            {isFetchingMore ? (
              <Loader2 className="wui-egrid-icon wui-egrid-icon--spin" aria-hidden />
            ) : null}
          </div>
        ) : null}
      </div>

      {selectedRows.size > 0 && config.enableRowSelection ? (
        <GridSelectionBar
          count={selectedRows.size}
          text={text}
          canBulkDelete={!!actions.onBulkDelete}
          onBulkDelete={() => void handleBulkDelete()}
          onClear={() => setSelectedRows(new Set())}
        />
      ) : null}
    </div>
  );
}

function computeTableWidth<TEntity>(
  config: EntityGridConfig<TEntity>,
  columns: GridColumnDef<TEntity>[],
): number {
  return columns.reduce((sum, c) => sum + c.width, 0) + (config.showRowNumbers ? 48 : 0);
}

function computeColumnSpan<TEntity>(
  config: EntityGridConfig<TEntity>,
  columns: GridColumnDef<TEntity>[],
): number {
  return columns.length + (config.showRowNumbers ? 1 : 0);
}

function GridEmptyRow({ colSpan, label }: Readonly<{ colSpan: number; label: string }>) {
  return (
    <tr>
      <td className="wui-egrid-empty" colSpan={colSpan}>
        {label}
      </td>
    </tr>
  );
}

function useLoadMoreSentinel(
  onLoadMore: (() => void) | undefined,
  hasMore: boolean | undefined,
  isFetchingMore: boolean | undefined,
) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!onLoadMore || !hasMore) return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingMore) onLoadMore();
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [onLoadMore, hasMore, isFetchingMore]);
  return sentinelRef;
}

/**
 * Left: Sort, Filter, the app's own controls. Right: search, export and the
 * primary New button, in the platform's order.
 */
function GridToolbar<TEntity>({
  config,
  columns,
  actions,
  labels,
  text,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  sort,
  onSortChange,
  filters,
  toolbarActions,
  onExport,
}: Readonly<{
  config: EntityGridConfig<TEntity>;
  columns: GridColumnDef<TEntity>[];
  actions: EntityGridActions<TEntity>;
  labels: EntityGridLabels | undefined;
  text: ResolvedLabels;
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string | undefined;
  sort: GridSortConfig;
  onSortChange: (sort: GridSortConfig) => void;
  filters: ReactNode;
  toolbarActions: ReactNode;
  onExport: () => void;
}>) {
  const sortable = columns.filter((c) => c.sortable !== false);
  const showSort = config.enableSort !== false && sortable.length > 0;
  return (
    <div className="wui-egrid-toolbar">
      <div className="wui-egrid-toolbar__left">
        {showSort ? (
          <SortMenu columns={sortable} sort={sort} onSortChange={onSortChange} text={text} />
        ) : null}
        {filters}
        {toolbarActions}
      </div>
      <div className="wui-egrid-toolbar__right">
        <SearchButton
          value={searchValue}
          onChange={onSearchChange}
          label={text.search}
          placeholder={searchPlaceholder ?? text.search}
        />
        {config.enableExport === false ? null : (
          <Button
            variant="outline"
            size="sm"
            className="wui-egrid-tool wui-egrid-export"
            title={text.export}
            onClick={onExport}
          >
            <Download className="wui-egrid-icon" aria-hidden />
            <span className="wui-egrid-export__label">{text.export}</span>
          </Button>
        )}
        {actions.onCreateEntity ? (
          <Button size="sm" className="wui-egrid-new" onClick={actions.onCreateEntity}>
            <Plus className="wui-egrid-icon wui-egrid-icon--new" aria-hidden />
            {labels?.newEntity ?? `New ${config.entityName.toLowerCase()}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function SortMenu<TEntity>({
  columns,
  sort,
  onSortChange,
  text,
}: Readonly<{
  columns: GridColumnDef<TEntity>[];
  sort: GridSortConfig;
  onSortChange: (sort: GridSortConfig) => void;
  text: ResolvedLabels;
}>) {
  const active = sort.field !== null && sort.direction !== null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn('wui-egrid-tool', active && 'wui-egrid-tool--active')}
        >
          {text.sort}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="wui-egrid-sort-menu">
        {columns.map((column) =>
          (['asc', 'desc'] as const).map((direction) => {
            const current = sort.field === column.id && sort.direction === direction;
            return (
              <DropdownMenuItem
                key={`${column.id}-${direction}`}
                className="wui-egrid-sort-item"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => onSortChange({ field: column.id, direction })}
              >
                {direction === 'asc' ? (
                  <ArrowUp className="wui-egrid-icon" aria-hidden />
                ) : (
                  <ArrowDown className="wui-egrid-icon" aria-hidden />
                )}
                <span className="wui-egrid-sort-item__label">
                  {column.name} · {direction === 'asc' ? text.sortAscending : text.sortDescending}
                </span>
                {current ? <Check className="wui-egrid-icon" aria-hidden /> : null}
              </DropdownMenuItem>
            );
          }),
        )}
        {active ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="wui-egrid-sort-item"
              onClick={() => onSortChange({ field: null, direction: null })}
            >
              <X className="wui-egrid-icon" aria-hidden />
              <span className="wui-egrid-sort-item__label">{text.clearSort}</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** An icon button that opens into a search field and closes again when left empty. */
function SearchButton({
  value,
  onChange,
  label,
  placeholder,
}: Readonly<{ value: string; onChange: (value: string) => void; label: string; placeholder: string }>) {
  const [open, setOpen] = useState(value !== '');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pressing = useRef(false);
  const expanded = open || value !== '';
  const closable = open && value === '';

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // A press elsewhere closes the empty field on its click, not on the blur
  // before it: in a narrow toolbar the field has its own line, and closing it
  // mid-press would move the rows below away from under the pointer.
  useEffect(() => {
    if (!closable) return;
    const onMouseDown = (event: globalThis.MouseEvent) => {
      pressing.current = event.target !== inputRef.current;
    };
    const onClick = () => {
      if (!pressing.current) return;
      pressing.current = false;
      setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('click', onClick, true);
    return () => {
      pressing.current = false;
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [closable]);

  if (!expanded) {
    return (
      <Button
        variant="outline"
        size="icon-sm"
        className="wui-egrid-tool"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <Search className="wui-egrid-icon" aria-hidden />
      </Button>
    );
  }
  return (
    <div className="wui-egrid-search">
      <Search className="wui-egrid-search__icon" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (value === '' && !pressing.current) setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          onChange('');
          setOpen(false);
        }}
        placeholder={placeholder}
        aria-label={label}
        className="wui-egrid-search__input"
      />
    </div>
  );
}

function GridSelectionBar({
  count,
  text,
  canBulkDelete,
  onBulkDelete,
  onClear,
}: Readonly<{
  count: number;
  text: ResolvedLabels;
  canBulkDelete: boolean;
  onBulkDelete: () => void;
  onClear: () => void;
}>) {
  return (
    <div className="wui-egrid-selection" role="status">
      <span className="wui-egrid-selection__count">
        <span className="wui-egrid-selection__badge">{count}</span>
        {text.selected}
      </span>
      {canBulkDelete ? (
        <Button variant="destructive" size="sm" onClick={onBulkDelete}>
          <Trash2 className="wui-egrid-icon" aria-hidden />
          {text.delete}
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onClear}>
        <X className="wui-egrid-icon" aria-hidden />
        {text.clearSelection}
      </Button>
    </div>
  );
}

function GridCheckbox({
  checked,
  onChange,
  label,
}: Readonly<{ checked: boolean; onChange: () => void; label: string }>) {
  return (
    <input
      type="checkbox"
      className="wui-egrid-checkbox"
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      aria-label={label}
    />
  );
}

function GridTableHead<TEntity>({
  config,
  columns,
  sort,
  onSort,
  text,
  allSelected,
  onToggleAll,
}: Readonly<{
  config: EntityGridConfig<TEntity>;
  columns: GridColumnDef<TEntity>[];
  sort: GridSortConfig;
  onSort: (fieldId: string) => void;
  text: ResolvedLabels;
  allSelected: boolean;
  onToggleAll: () => void;
}>) {
  return (
    <thead>
      <tr>
        {config.showRowNumbers ? <th className="wui-egrid-th wui-egrid-th--num">#</th> : null}
        {columns.map((col, index) => (
          <GridHeaderCell
            key={col.id}
            column={col}
            primary={index === 0}
            sort={sort}
            onSort={onSort}
            leading={
              index === 0 && config.enableRowSelection ? (
                <GridCheckbox checked={allSelected} onChange={onToggleAll} label={text.selectAll} />
              ) : null
            }
          />
        ))}
      </tr>
    </thead>
  );
}

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const;

function GridHeaderCell<TEntity>({
  column,
  primary,
  sort,
  onSort,
  leading,
}: Readonly<{
  column: GridColumnDef<TEntity>;
  primary: boolean;
  sort: GridSortConfig;
  onSort: (fieldId: string) => void;
  leading: ReactNode;
}>) {
  const active = sort.field === column.id && sort.direction !== null;
  const ariaSort = active ? ARIA_SORT[sort.direction ?? 'asc'] : undefined;
  const Arrow = sort.direction === 'desc' ? ArrowDown : ArrowUp;
  // The first (name) column has no icon, as on the platform.
  const icon = !primary && column.icon ? <column.icon className="wui-egrid-th__icon" /> : null;
  const label = <span className="wui-egrid-th__text">{column.name}</span>;
  return (
    <th
      className={cn('wui-egrid-th', primary && 'wui-egrid-th--primary')}
      style={{ width: column.width, minWidth: column.width }}
      aria-sort={ariaSort}
    >
      <div className="wui-egrid-th__inner">
        {leading}
        {column.sortable === false ? (
          <span className="wui-egrid-th__label">
            {icon}
            {label}
          </span>
        ) : (
          <button type="button" className="wui-egrid-th__label" onClick={() => onSort(column.id)}>
            {icon}
            {label}
            {active ? <Arrow className="wui-egrid-th__arrow" aria-hidden /> : null}
          </button>
        )}
      </div>
    </th>
  );
}

/** Whether a cell may be edited inline (grid-level flag + column-level flags). */
function isCellEditable<TEntity>(
  config: EntityGridConfig<TEntity>,
  column: GridColumnDef<TEntity>,
): boolean {
  return config.enableInlineEditing !== false && column.editable !== false && !!column.setValue;
}

function GridRow<TEntity>({
  entity,
  id,
  index,
  selected,
  active,
  columns,
  config,
  text,
  editingCell,
  onRowClick,
  onToggle,
  onStartEdit,
  onStopEdit,
  onCommit,
}: Readonly<{
  entity: TEntity;
  id: string;
  index: number;
  selected: boolean;
  active: boolean;
  columns: GridColumnDef<TEntity>[];
  config: EntityGridConfig<TEntity>;
  text: ResolvedLabels;
  editingCell: EditingCell | null;
  onRowClick?: (entity: TEntity) => void;
  onToggle: (id: string) => void;
  onStartEdit: (cell: EditingCell) => void;
  onStopEdit: () => void;
  onCommit: (column: GridColumnDef<TEntity>, value: unknown) => void;
}>) {
  return (
    <tr
      className={cn(
        'wui-egrid-row',
        selected && 'wui-egrid-row--selected',
        active && 'wui-egrid-row--active',
        onRowClick && 'wui-egrid-row--link',
      )}
      onClick={() => onRowClick?.(entity)}
    >
      {config.showRowNumbers ? <td className="wui-egrid-td wui-egrid-td--num">{index + 1}</td> : null}
      {columns.map((col, columnIndex) => {
        const primary = columnIndex === 0;
        const editable = !primary && isCellEditable(config, col);
        const isEditing = editable && editingCell?.rowId === id && editingCell?.fieldId === col.id;
        // One click edits an editable cell, as on the platform; others open the record.
        const onCellClick = (event: MouseEvent) => {
          if (!editable || isEditing) return;
          event.stopPropagation();
          onStartEdit({ rowId: id, fieldId: col.id });
        };
        return (
          <td
            key={col.id}
            className={cn(
              'wui-egrid-td',
              primary && 'wui-egrid-td--primary',
              editable && 'wui-egrid-td--editable',
            )}
            style={{ width: col.width, minWidth: col.width }}
            onClick={onCellClick}
          >
            <div className="wui-egrid-cell">
              {primary ? (
                <PrimaryCell
                  entity={entity}
                  column={col}
                  config={config}
                  selectable={!!config.enableRowSelection}
                  selected={selected}
                  onToggle={() => onToggle(id)}
                  selectLabel={text.selectRow(config.getEntityName(entity))}
                  onOpen={onRowClick ? () => onRowClick(entity) : undefined}
                />
              ) : (
                <GridCellContent
                  entity={entity}
                  column={col}
                  editable={editable}
                  isEditing={isEditing}
                  onCommit={(next) => onCommit(col, next)}
                  onCancel={onStopEdit}
                />
              )}
            </div>
          </td>
        );
      })}
    </tr>
  );
}

/** The name cell: checkbox, avatar and the record's name, which opens it. */
function PrimaryCell<TEntity>({
  entity,
  column,
  config,
  selectable,
  selected,
  onToggle,
  selectLabel,
  onOpen,
}: Readonly<{
  entity: TEntity;
  column: GridColumnDef<TEntity>;
  config: EntityGridConfig<TEntity>;
  selectable: boolean;
  selected: boolean;
  onToggle: () => void;
  selectLabel: string;
  onOpen?: () => void;
}>) {
  const name = config.getEntityName(entity);
  const value = column.getValue(entity);
  const content = column.render ? column.render(entity, value) : name;
  const showAvatar = !!config.getEntityAvatar || config.showAvatar === true;
  return (
    <div className="wui-egrid-primary">
      {selectable ? <GridCheckbox checked={selected} onChange={onToggle} label={selectLabel} /> : null}
      {showAvatar ? <Avatar name={name} src={config.getEntityAvatar?.(entity)} /> : null}
      {onOpen ? (
        <button
          type="button"
          className="wui-egrid-primary__name"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
        >
          {content}
        </button>
      ) : (
        <span className="wui-egrid-primary__name">{content}</span>
      )}
    </div>
  );
}

function GridCellContent<TEntity>({
  entity,
  column,
  editable,
  isEditing,
  onCommit,
  onCancel,
}: Readonly<{
  entity: TEntity;
  column: GridColumnDef<TEntity>;
  editable: boolean;
  isEditing: boolean;
  onCommit: (value: unknown) => void;
  onCancel: () => void;
}>) {
  const value = column.getValue(entity);
  if (isEditing) {
    return <CellEditor column={column} value={value} onCommit={onCommit} onCancel={onCancel} />;
  }
  if (column.type === 'checkbox' && editable) {
    return <CheckboxEditor value={!!value} onCommit={onCommit} />;
  }
  if (column.render) {
    return <>{column.render(entity, value)}</>;
  }
  return <DefaultCell column={column} value={value} />;
}

/** A status pill as the platform's grids show them: the option's colours, or secondary ones. */
export function StatusPill({ style, value }: Readonly<{ style?: StatusStyle; value: string }>) {
  const coloured = !!(style?.color || style?.bg);
  return (
    <span
      className={cn('wui-egrid-pill', !coloured && 'wui-egrid-pill--plain')}
      style={coloured ? { color: style?.color, background: style?.bg } : undefined}
    >
      {style?.label ?? value}
    </span>
  );
}

function DefaultCell<TEntity>({
  column,
  value,
}: Readonly<{
  column: GridColumnDef<TEntity>;
  value: unknown;
}>) {
  if (column.type === 'single-select' && typeof value === 'string' && value !== '') {
    return <StatusPill style={column.selectConfig?.[value]} value={value} />;
  }
  if (column.type === 'multi-select' && Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === 'string' && item !== '');
    if (items.length === 0) return null;
    return (
      <span className="wui-egrid-pills">
        {items.map((item) => (
          <StatusPill key={item} style={column.selectConfig?.[item]} value={item} />
        ))}
      </span>
    );
  }
  const text = formatDisplayValue(column.type, value);
  // An empty cell stays empty, as on the platform.
  if (!text) return null;
  return <span className="wui-egrid-cell-text">{text}</span>;
}

function toEditorNumber(value: unknown): number | null {
  if (typeof value === 'number') return value;
  return value == null ? null : Number(value);
}

const TEXT_INPUT_TYPES: Partial<Record<string, 'email' | 'url' | 'tel'>> = {
  email: 'email',
  url: 'url',
  phone: 'tel',
};

function textInputTypeFor(columnType: string): 'email' | 'url' | 'tel' | 'text' {
  return TEXT_INPUT_TYPES[columnType] ?? 'text';
}

function CellEditor<TEntity>({
  column,
  value,
  onCommit,
  onCancel,
}: Readonly<{
  column: GridColumnDef<TEntity>;
  value: unknown;
  onCommit: (value: unknown) => void;
  onCancel: () => void;
}>) {
  if (column.type === 'number' || column.type === 'currency' || column.type === 'percent') {
    return <NumberEditor value={toEditorNumber(value)} onCommit={onCommit} onCancel={onCancel} />;
  }
  if (column.type === 'single-select' && column.options) {
    return (
      <SelectEditor
        value={typeof value === 'string' ? value : null}
        options={column.options}
        optionConfig={column.selectConfig}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }
  if (column.type === 'checkbox') {
    return <CheckboxEditor value={!!value} onCommit={onCommit} />;
  }
  return (
    <TextEditor
      value={value == null ? '' : asText(value)}
      type={textInputTypeFor(column.type)}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}

export type { EntityGridProps, EntityGridConfig, EntityGridActions, GridColumnDef } from './types';
