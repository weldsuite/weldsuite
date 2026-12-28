
import React, { createContext, useContext, useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { idsInRange, withRangeSelected } from '@/lib/range-selection';
import { parseCalendarDay } from '@/lib/calendar-day';
import {
  GridContextValue,
  GridRowContextValue,
  GridRowConfig,
  GridState,
  EntityGridConfig,
  EntityGridActions,
  GridColumnDef,
  GridSortConfig,
  GridFilter,
  GridPaginationState,
  EditingCell,
  OpenPopover,
  FieldType,
  CalculationType,
} from './types';
import { LucideIcon } from 'lucide-react';
import { getDefaultWidthForFieldType, getDefaultValueForFieldType } from './utils/calculations';
import { getLocale, getTranslations } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { plural } from '@/lib/i18n/plural';
import { interpolate } from '@/lib/i18n/provider';
import { setEditingCellValue } from './editing-store';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useQueryClient } from '@tanstack/react-query';
import { gridViewQueryKey } from '@/hooks/queries/use-settings-queries';
import { useGridViewPersistence, type GridViewPayload } from './use-grid-view-persistence';
import { applyColumnOrder, readStoredColumnOrder, writeStoredColumnOrder } from './column-order';
import { reconcileSavedVisibility, reconcileSavedWidths, sameRecord } from './saved-view';
import { filterGridRows } from './utils/grid-filter';
import { caughtUpFields, dropFields, pickFields, type SavedUpdate } from './utils/optimistic-updates';

// Create the context with a generic type
const GridContext = createContext<GridContextValue<unknown> | null>(null);
const GridRowContext = createContext<GridRowContextValue<unknown> | null>(null);

// Provider props
interface GridProviderProps<TEntity> {
  config: EntityGridConfig<TEntity>;
  actions: EntityGridActions<TEntity>;
  entities: TEntity[];
  pagination?: GridPaginationState;
  /**
   * Externally-controlled sort (e.g. synced to the URL by `EntityGrid`). When
   * provided, every sort change is also reported via `onSortChange` so the
   * caller can re-fetch server-sorted data — paginated grids can't sort
   * client-side since they only ever hold one page of rows.
   */
  initialSort?: GridSortConfig;
  onSortChange?: (sort: GridSortConfig) => void;
  children: React.ReactNode;
}

type CalcValues = {
  allValues: unknown[];
  values: unknown[];
  fieldType: FieldType;
  /** `currency` columns: the ISO code all rows share, when they share one. */
  currencyCode?: string;
};

const isEmptyCheckValue = (v: unknown) => v === false || v === null || v === undefined;
const uiLocale = () => getIntlLocale(getLocale());
const percentOf = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%';
/** A footer figure; money in the rows' currency when they share one, `$` as before otherwise. */
function formatCalcNumber(v: number, fieldType: FieldType, currencyCode?: string, fractionDigits?: number): string {
  if (fieldType !== 'currency') return fractionDigits === undefined ? v.toLocaleString(uiLocale()) : v.toFixed(fractionDigits);
  if (currencyCode) {
    try {
      return new Intl.NumberFormat(uiLocale(), {
        style: 'currency',
        currency: currencyCode,
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      }).format(v);
    } catch {
      // An unknown code: fall through to the plain figure.
    }
  }
  return `$${fractionDigits === undefined ? v.toLocaleString(uiLocale()) : v.toFixed(fractionDigits)}`;
}
const numericValues = (values: unknown[]) => values.filter((v) => typeof v === 'number') as number[];
const parseDateValues = (values: unknown[]) =>
  values
    .map((v) => parseCalendarDay(v))
    .filter((d) => d !== undefined);

function countUnique(values: unknown[]): number {
  return new Set(values.map(String)).size;
}

function countDuplicates(values: unknown[]): number {
  const counts: Record<string, number> = {};
  values.forEach((v) => {
    const key = String(v);
    counts[key] = (counts[key] || 0) + 1;
  });
  return Object.values(counts).reduce((acc, c) => acc + (c > 1 ? c : 0), 0);
}

function medianOf(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function calcCountOrPercent(type: CalculationType, { allValues, values }: CalcValues): string | null {
  switch (type) {
    case 'count':
      return `${allValues.length}`;
    case 'count_empty':
      return `${allValues.length - values.length}`;
    case 'count_not_empty':
      return `${values.length}`;
    case 'count_unique':
      return `${countUnique(values)}`;
    case 'count_duplicates':
      return `${countDuplicates(values)}`;
    case 'percent_empty':
      return percentOf(allValues.length - values.length, allValues.length);
    case 'percent_not_empty':
      return percentOf(values.length, allValues.length);
    case 'percent_unique':
      return percentOf(countUnique(values), values.length);
    default:
      return null;
  }
}

function calcNumeric(type: CalculationType, { values, fieldType, currencyCode }: CalcValues): string | null {
  const fmt = (v: number) => formatCalcNumber(v, fieldType, currencyCode);
  const nums = numericValues(values);
  switch (type) {
    case 'sum':
      return fmt(nums.reduce((acc, v) => acc + v, 0));
    case 'average': {
      const avg = nums.length > 0 ? nums.reduce((acc, v) => acc + v, 0) / nums.length : 0;
      return formatCalcNumber(avg, fieldType, currencyCode, 2);
    }
    case 'median':
      return nums.length === 0 ? '0' : fmt(medianOf(nums));
    case 'min':
      return nums.length > 0 ? fmt(Math.min(...nums)) : '0';
    case 'max':
      return nums.length > 0 ? fmt(Math.max(...nums)) : '0';
    case 'range':
      return nums.length === 0 ? '0' : fmt(Math.max(...nums) - Math.min(...nums));
    default:
      return null;
  }
}

function calcChecked(type: CalculationType, { allValues, values }: CalcValues): string | null {
  switch (type) {
    case 'checked':
      return `${values.filter((v) => v === true).length}`;
    case 'unchecked':
      return `${allValues.filter(isEmptyCheckValue).length}`;
    case 'percent_checked':
      return percentOf(values.filter((v) => v === true).length, allValues.length);
    case 'percent_unchecked':
      return percentOf(allValues.filter(isEmptyCheckValue).length, allValues.length);
    default:
      return null;
  }
}

function calcDate(type: CalculationType, { values }: CalcValues): string | null {
  if (type !== 'earliest' && type !== 'latest' && type !== 'date_range') return null;
  const times = parseDateValues(values).map((d) => d.getTime());
  if (type === 'date_range') {
    if (times.length < 2) return '-';
    const days = Math.round((Math.max(...times) - Math.min(...times)) / (1000 * 60 * 60 * 24));
    return interpolate(plural(days, getTranslations('platformShell').entityGrid.days, getLocale()), { count: days });
  }
  if (times.length === 0) return '-';
  const pick = type === 'earliest' ? Math.min(...times) : Math.max(...times);
  return new Date(pick).toLocaleDateString(uiLocale());
}

function computeCalculation(
  allValues: unknown[],
  fieldType: FieldType,
  calculationType: CalculationType,
  currencyCode?: string,
): string {
  const values = allValues.filter((v) => v !== null && v !== undefined && v !== '');
  const ctx: CalcValues = { allValues, values, fieldType, currencyCode };
  return (
    calcCountOrPercent(calculationType, ctx) ??
    calcNumeric(calculationType, ctx) ??
    calcChecked(calculationType, ctx) ??
    calcDate(calculationType, ctx) ??
    ''
  );
}

export function GridProvider<TEntity>({
  config,
  actions,
  entities,
  pagination,
  initialSort,
  onSortChange,
  children,
}: Readonly<GridProviderProps<TEntity>>) {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const gridName = config.gridViewName || config.entityName.toLowerCase();

  // Apply initialVisibility from server to columns
  const applyInitialVisibility = useCallback(
    (cols: GridColumnDef<TEntity>[]): GridColumnDef<TEntity>[] => {
      const saved = config.initialVisibility;
      if (!saved || Object.keys(saved).length === 0) return cols;
      return cols.map((col) => (col.id in saved ? { ...col, visible: saved[col.id] } : col));
    },
    [config.initialVisibility]
  );

  // Initialize column widths from config, overridden by saved widths
  const initialColumnWidths = useMemo(() => {
    const widths: Record<string, number> = {};
    config.columns.forEach((col) => {
      widths[col.id] = col.width;
    });
    // Apply saved widths from server
    if (config.initialColumnWidths) {
      Object.entries(config.initialColumnWidths).forEach(([id, width]) => {
        widths[id] = width;
      });
    }
    return widths;
  }, [config.columns, config.initialColumnWidths]);

  // State — apply saved visibility from server on first render
  // The order the user gave the columns, null while it is the config's own.
  const [storedColumnOrder] = useState(() => readStoredColumnOrder(gridName));
  const columnOrderRef = useRef(storedColumnOrder);
  const [columns, setColumns] = useState<GridColumnDef<TEntity>[]>(() =>
    applyColumnOrder(applyInitialVisibility(config.columns), storedColumnOrder),
  );
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(initialColumnWidths);
  const [tickedRows, setSelectedRows] = useState<Set<string>>(new Set());
  // editingCell lives in an external store (editing-store.ts) so that only the
  // specific cell subscribing via useIsCellEditing() re-renders on change.
  const setEditingCell = useCallback(
    (cell: EditingCell | null) => setEditingCellValue(cell),
    [],
  );
  const [editValue, setEditValue] = useState<unknown>('');
  const [openPopover, setOpenPopover] = useState<OpenPopover | null>(null);
  const [sortConfig, setSortConfig] = useState<GridSortConfig>(
    initialSort ?? { field: null, direction: null },
  );

  // Keep local sort state in sync when the controlling caller changes it
  // externally (e.g. browser back/forward navigating the `sort`/`sortDir`
  // URL params).
  useEffect(() => {
    if (!initialSort) return;
    setSortConfig((prev) =>
      prev.field === initialSort.field && prev.direction === initialSort.direction
        ? prev
        : initialSort,
    );
  }, [initialSort]);
  const [filters, setFilters] = useState<GridFilter[]>([]);
  const [fieldCalculations, setFieldCalculations] = useState<Record<string, CalculationType>>({});
  const [customFieldData, setCustomFieldData] = useState<Record<string, Record<string, unknown>>>({});
  const [optimisticUpdates, setOptimisticUpdates] = useState<Record<string, Partial<TEntity>>>({});
  const [isExporting, setIsExporting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // The saved view can reach us after we mounted (the grid renders with the
  // config defaults while the persisted query cache is still restoring after a
  // reload, or the view is refetched). Layer it onto what is showing, leaving
  // columns the user changed in the meantime alone. Done while rendering rather
  // than in an effect so the corrected columns commit together with the new
  // view: the persistence hook below must never see the new baseline next to
  // stale columns, or it would save the defaults over the user's view.
  const [appliedView, setAppliedView] = useState({
    visibility: config.initialVisibility,
    widths: config.initialColumnWidths,
  });
  if (
    !sameRecord(appliedView.visibility, config.initialVisibility) ||
    !sameRecord(appliedView.widths, config.initialColumnWidths)
  ) {
    const previous = appliedView;
    const { initialVisibility, initialColumnWidths, columns: configColumns } = config;
    setAppliedView({ visibility: initialVisibility, widths: initialColumnWidths });
    setColumns((current) =>
      reconcileSavedVisibility(current, { previous: previous.visibility, next: initialVisibility, configColumns }),
    );
    setColumnWidths((current) =>
      reconcileSavedWidths(current, {
        previous: previous.widths,
        next: initialColumnWidths,
        configWidths: Object.fromEntries(configColumns.map((col) => [col.id, col.width])),
      }),
    );
  }

  // Persist visibility + widths (debounced) — but only when the user actually
  // changed them relative to the last-saved view, never while hydrating.
  // Config re-syncs (custom fields / statuses arriving, unrelated row updates)
  // alter `columns` without being user changes and must not PUT.
  const queryClient = useQueryClient();
  const saveGridView = useCallback(
    async (payload: GridViewPayload) => {
      // app-api PUT /api/grid-views/:gridName (was api-worker
      // PUT /settings/grid-views/:gridName).
      const client = await getClient();
      await client.put(`/grid-views/${gridName}`, payload);
      // Keep the cached saved view in step so a remount (navigate away and
      // back) hydrates from what was just saved, not a stale copy.
      queryClient.setQueryData(gridViewQueryKey(gridName), payload);
    },
    [getClient, gridName, queryClient],
  );
  useGridViewPersistence({
    columns,
    columnWidths,
    configColumns: config.columns,
    initialVisibility: config.initialVisibility,
    initialColumnWidths: config.initialColumnWidths,
    save: saveGridView,
  });

  // Sync columns when config.columns changes (e.g. new custom field defs fetched)
  // Preserves user visibility overrides for existing columns, adds new ones
  const configColumnsRef = useRef(config.columns);
  useEffect(() => {
    if (configColumnsRef.current === config.columns) return;
    const previousConfigById = new Map(configColumnsRef.current.map((c) => [c.id, c]));
    configColumnsRef.current = config.columns;

    setColumns((prev) => {
      const prevById = new Map(prev.map((c) => [c.id, c]));
      const merged = config.columns.map((configCol) => {
        const existing = prevById.get(configCol.id);
        // The same definition as before (the config is rebuilt whenever one
        // column changes, e.g. the tag options when a page of rows loads):
        // keep the column object, so the cells of that column do not re-render.
        if (existing && previousConfigById.get(configCol.id) === configCol) return existing;
        if (existing) {
          // Keep user's visibility override, update the rest from config
          return { ...configCol, visible: existing.visible };
        }
        // For new columns not yet in state, apply saved visibility if available
        if (config.initialVisibility && configCol.id in config.initialVisibility) {
          return { ...configCol, visible: config.initialVisibility[configCol.id] };
        }
        return configCol;
      });
      // Keep any purely local columns (e.g. addColumn-created) that aren't in config
      const configIds = new Set(config.columns.map((c) => c.id));
      const localOnly = prev.filter((c) => !configIds.has(c.id));
      return applyColumnOrder([...merged, ...localOnly], columnOrderRef.current);
    });

    // Also sync widths for new columns (prefer saved widths over defaults)
    // For enrichment columns, always apply the registry default width
    setColumnWidths((prev) => {
      const next = { ...prev };
      config.columns.forEach((col) => {
        if (!(col.id in next) || col.isEnrichField) {
          next[col.id] = config.initialColumnWidths?.[col.id] ?? col.width;
        }
      });
      return next;
    });
  }, [config.columns, config.initialColumnWidths, config.initialVisibility]);

  // Visible columns, one array per `columns` so rows can compare it.
  const visibleColumns = useMemo(() => columns.filter((col) => col.visible !== false), [columns]);
  const getVisibleColumns = useCallback(() => visibleColumns, [visibleColumns]);

  // Filter entities based on active filters
  const filteredEntities = useMemo(
    () => filterGridRows(entities, filters, columns),
    [entities, filters, columns],
  );

  // The ticked rows that are shown. Every action on the selection takes these,
  // so it never reaches a row that a search or filter hides.
  const selectedRows = useMemo(() => {
    if (tickedRows.size === 0) return tickedRows;
    const shown = new Set<string>();
    for (const entity of filteredEntities) {
      const id = config.getEntityId(entity);
      if (tickedRows.has(id)) shown.add(id);
    }
    return shown.size === tickedRows.size ? tickedRows : shown;
  }, [tickedRows, filteredEntities, config]);

  // Get entity with optimistic updates applied
  const getEntityWithOptimisticUpdates = useCallback(
    (entity: TEntity): TEntity => {
      const id = config.getEntityId(entity);
      const updates = optimisticUpdates[id];
      if (!updates) return entity;
      return { ...entity, ...updates };
    },
    [config, optimisticUpdates]
  );

  // This render's values, for the callbacks below that keep one identity (so
  // the row context does not change with them) but must act on the current
  // columns, rows and actions when they run.
  const latestRef = useRef({ columns, entities, filteredEntities, config, actions, editValue, optimisticUpdates, t });
  useLayoutEffect(() => {
    latestRef.current = { columns, entities, filteredEntities, config, actions, editValue, optimisticUpdates, t };
  });

  // An edit stays on top of its row only until the row's own data has it.
  // After that it would hide what the record panel or a colleague changes.
  const savedUpdatesRef = useRef<SavedUpdate[]>([]);
  const settleSavedUpdates = useCallback(() => {
    if (savedUpdatesRef.current.length === 0) return;
    const { entities: rows, config: latestConfig } = latestRef.current;
    const rowsById = new Map(rows.map((row) => [latestConfig.getEntityId(row), row]));
    const waiting: SavedUpdate[] = [];
    for (const update of savedUpdatesRef.current) {
      const row = rowsById.get(update.entityId);
      const all = Object.keys(update.patch);
      const settled = row ? caughtUpFields(update, row) : all;
      setOptimisticUpdates((prev) => dropFields(prev, update.entityId, update.patch, settled));
      const left = all.filter((field) => !settled.includes(field));
      if (left.length > 0) {
        waiting.push({ ...update, patch: Object.fromEntries(left.map((field) => [field, update.patch[field]])) });
      }
    }
    savedUpdatesRef.current = waiting;
  }, []);
  useEffect(() => settleSavedUpdates(), [entities, settleSavedUpdates]);

  /** Shows `patch` on the row right away, saves it, and takes it back when that fails. */
  const updateRow = useCallback(
    async (entityId: string, patch: Partial<TEntity>) => {
      const latest = latestRef.current;
      const entity = latest.entities.find((e) => latest.config.getEntityId(e) === entityId);
      if (!entity) return;
      const fields = patch as Record<string, unknown>;
      const base = pickFields(entity, fields);

      setOptimisticUpdates((prev) => ({
        ...prev,
        [entityId]: { ...prev[entityId], ...patch } as Partial<TEntity>,
      }));

      const result = await latest.actions
        .onUpdateEntity(entityId, fields)
        .catch((): { success: boolean; error?: string } => ({ success: false }));
      if (result.success) {
        savedUpdatesRef.current.push({ entityId, patch: fields, base });
        settleSavedUpdates();
      } else {
        setOptimisticUpdates((prev) => dropFields(prev, entityId, fields, Object.keys(fields)));
        toast.error(result.error || latest.t('sweep.entities.updateFailed'));
      }
    },
    [settleSavedUpdates],
  );

  // Update entity field
  const updateEntityField = useCallback(
    async (entityId: string, fieldId: string, value: unknown) => {
      const latest = latestRef.current;
      const column = latest.columns.find((c) => c.id === fieldId);
      if (!column?.setValue) {
        // Defense in depth — the cell layer already refuses to open an
        // editor for a column with no `setValue` (or `editable: false`), so
        // this should be unreachable in practice. If it ever is, surface it
        // instead of silently dropping the edit.
        console.warn(`Cannot update field ${fieldId}: no setValue defined`);
        toast.error(latest.t('sweep.entities.updateFailed'));
        return;
      }

      const entity = latest.entities.find((e) => latest.config.getEntityId(e) === entityId);
      if (!entity) return;

      // From the row as shown: custom fields are saved as one map, so a second
      // quick edit must include the first one, which is still being saved.
      const shown = { ...entity, ...latest.optimisticUpdates[entityId] };
      await updateRow(entityId, column.setValue(shown, value) as Partial<TEntity>);
    },
    [updateRow]
  );

  // Update custom field value
  const updateCustomFieldValue = useCallback(
    (entityId: string, fieldId: string, value: unknown) => {
      setCustomFieldData((prev) => ({
        ...prev,
        [entityId]: {
          ...prev[entityId],
          [fieldId]: value,
        },
      }));
    },
    []
  );

  // Get custom field value
  const getCustomFieldValue = useCallback(
    (entityId: string, fieldId: string): unknown => {
      return customFieldData[entityId]?.[fieldId];
    },
    [customFieldData]
  );

  // Add new column
  const addColumn = useCallback(
    (type: FieldType, name: string, icon: LucideIcon) => {
      const newFieldId = `custom_${Date.now()}`;
      const newColumn: GridColumnDef<TEntity> = {
        id: newFieldId,
        name,
        type,
        width: getDefaultWidthForFieldType(type),
        icon,
        visible: true,
        editable: true,
        isCustom: true,
        options:
          type === 'single-select' || type === 'multi-select'
            ? [
                t('sweep.entities.optionN', { n: 1 }),
                t('sweep.entities.optionN', { n: 2 }),
                t('sweep.entities.optionN', { n: 3 }),
              ]
            : undefined,
        getValue: (entity: TEntity) => customFieldData[config.getEntityId(entity)]?.[newFieldId],
        setValue: (entity: TEntity, value: unknown) => ({ [newFieldId]: value }),
      };

      setColumns((prev) => [...prev, newColumn]);
      setColumnWidths((prev) => ({ ...prev, [newFieldId]: newColumn.width }));

      // Initialize default values for all entities
      const newCustomData: Record<string, Record<string, unknown>> = { ...customFieldData };
      entities.forEach((entity) => {
        const id = config.getEntityId(entity);
        if (!newCustomData[id]) {
          newCustomData[id] = {};
        }
        newCustomData[id][newFieldId] = getDefaultValueForFieldType(type);
      });
      setCustomFieldData(newCustomData);

      toast.success(t('sweep.entities.addedColumn', { name }));
    },
    [config, entities, customFieldData, t]
  );

  // Show a hidden column
  const showColumn = useCallback(
    (fieldId: string) => {
      setColumns((prev) => prev.map((c) => (c.id === fieldId ? { ...c, visible: true } : c)));
      const column = columns.find((c) => c.id === fieldId);
      if (column) {
        toast.success(t('sweep.entities.addedColumn', { name: column.name }));
      }
    },
    [columns, t]
  );

  // Delete column (enrichment columns are hidden instead of removed so they can be re-added)
  const deleteColumn = useCallback(
    (fieldId: string) => {
      const column = columns.find((c) => c.id === fieldId);
      if (!column?.isCustom) {
        toast.error(t('sweep.entities.cannotDeleteBuiltInColumns'));
        return;
      }
      // A custom field's column: the page confirms and deletes the attribute.
      if (column.onDelete) {
        column.onDelete();
        return;
      }
      // Enrichment columns, and stored fields the page offers no delete for,
      // are hidden: removing them here alone would come back on reload.
      if (column.isEnrichField || !column.id.startsWith('custom_')) {
        setColumns((prev) => prev.map((c) => c.id === fieldId ? { ...c, visible: false } : c));
        toast.success(t('sweep.entities.columnHidden'));
      } else {
        setColumns((prev) => prev.filter((c) => c.id !== fieldId));
        toast.success(t('sweep.entities.columnDeleted'));
      }
    },
    [columns, t]
  );

  // Handle sort — reports the change externally (e.g. to sync the URL and
  // re-fetch server-sorted data) in addition to updating local state so the
  // toolbar highlights the active sort immediately.
  const handleSort = useCallback(
    (fieldId: string, direction: 'asc' | 'desc') => {
      const next: GridSortConfig = { field: fieldId, direction };
      setSortConfig(next);
      onSortChange?.(next);
    },
    [onSortChange],
  );

  // Clear sort — same external reporting as handleSort.
  const clearSort = useCallback(() => {
    const next: GridSortConfig = { field: null, direction: null };
    setSortConfig(next);
    onSortChange?.(next);
  }, [onSortChange]);

  // Handle hide column
  const handleHideColumn = useCallback((fieldId: string) => {
    setColumns((prev) => prev.map((c) => (c.id === fieldId ? { ...c, visible: false } : c)));
  }, []);

  // Handle move column
  const handleMoveColumn = useCallback((fieldId: string, direction: 'left' | 'right') => {
    const current = latestRef.current.columns;
    const currentIndex = current.findIndex((c) => c.id === fieldId);
    if (currentIndex === -1) return;

    // The next column that is shown: changing places with a hidden one would
    // look as if nothing happened.
    const step = direction === 'left' ? -1 : 1;
    let newIndex = currentIndex + step;
    while (current[newIndex]?.visible === false) newIndex += step;
    if (newIndex < 0 || newIndex >= current.length) return;

    const order = current.map((c) => c.id);
    [order[currentIndex], order[newIndex]] = [order[newIndex]!, order[currentIndex]!];
    columnOrderRef.current = order;
    writeStoredColumnOrder(gridName, order);
    setColumns((prev) => applyColumnOrder(prev, order));
  }, [gridName]);

  // Handle column resize
  const handleColumnResize = useCallback((fieldId: string, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [fieldId]: width }));
  }, []);

  // Calculate total table width (sum of data columns only)
  const calculateTableWidth = useCallback(() => {
    const visibleCols = getVisibleColumns();
    return visibleCols.reduce((total, col) => total + (columnWidths[col.id] || col.width), 0);
  }, [getVisibleColumns, columnWidths]);

  // Get calculation result for a field
  const getCalculationResult = useCallback(
    (fieldId: string, fieldType: FieldType, calculationType: CalculationType): string => {
      const column = columns.find((c) => c.id === fieldId);
      if (!column) return '';

      // How many rows there are, not how many are loaded so far.
      const total = pagination?.totalCount ?? pagination?.total;
      if (calculationType === 'count' && filters.length === 0 && total !== undefined) {
        return `${Math.max(total, entities.length)}`;
      }

      const allValues = filteredEntities.map((entity) => {
        // Only a column added in the grid itself keeps its values here.
        if (column.isCustom && column.id.startsWith('custom_')) {
          return customFieldData[config.getEntityId(entity)]?.[fieldId];
        }
        return column.getCalcValue ? column.getCalcValue(entity) : column.getValue(entity);
      });

      // One currency across the rows: show the figure in it.
      const codes = column.getCurrency
        ? new Set(filteredEntities.map((entity) => column.getCurrency?.(entity)).filter(Boolean))
        : new Set<string>();
      const currencyCode = codes.size === 1 ? (codes.values().next().value as string) : undefined;
      return computeCalculation(allValues, fieldType, calculationType, currencyCode);
    },
    [columns, entities, filteredEntities, filters, pagination, customFieldData, config]
  );

  // Build state object. editingCell is kept on the type for compat but always null
  // here — consumers must use useIsCellEditing() from editing-store to check.
  const state = useMemo((): GridState<TEntity> => ({
    columns,
    columnWidths,
    selectedRows,
    editingCell: null,
    editValue,
    openPopover,
    sortConfig,
    filters,
    fieldCalculations,
    customFieldData,
    optimisticUpdates,
    isExporting,
    isDeleting,
  }), [
    columns, columnWidths, selectedRows, editValue, openPopover, sortConfig, filters,
    fieldCalculations, customFieldData, optimisticUpdates, isExporting, isDeleting,
  ]);

  // Build context value
  const contextValue = useMemo((): GridContextValue<TEntity> => ({
    config,
    actions,
    state,
    entities,
    filteredEntities,
    pagination,
    setColumns,
    setColumnWidths,
    setSelectedRows,
    setEditingCell,
    setEditValue,
    setOpenPopover,
    setSortConfig,
    setFilters,
    setFieldCalculations,
    setCustomFieldData,
    setOptimisticUpdates,
    setIsExporting,
    setIsDeleting,
    getVisibleColumns,
    getEntityWithOptimisticUpdates,
    updateEntityField,
    updateCustomFieldValue,
    getCustomFieldValue,
    addColumn,
    showColumn,
    deleteColumn,
    handleSort,
    clearSort,
    handleHideColumn,
    handleMoveColumn,
    handleColumnResize,
    calculateTableWidth,
    getCalculationResult,
  }), [
    config, actions, state, entities, filteredEntities, pagination, setColumns, setColumnWidths,
    setSelectedRows, setEditingCell, setEditValue, setOpenPopover, setSortConfig, setFilters,
    setFieldCalculations, setCustomFieldData, setOptimisticUpdates, setIsExporting, setIsDeleting,
    getVisibleColumns, getEntityWithOptimisticUpdates, updateEntityField, updateCustomFieldValue,
    getCustomFieldValue, addColumn, showColumn, deleteColumn, handleSort, clearSort,
    handleHideColumn, handleMoveColumn, handleColumnResize, calculateTableWidth,
    getCalculationResult,
  ]);

  // Rows and cells read this instead of the context above (see
  // GridRowContextValue). Built from the config's fields rather than the
  // config object, which the grids rebuild whenever a column changes.
  const rowConfig = useMemo((): GridRowConfig<TEntity> => ({
    getEntityId: config.getEntityId,
    getEntityName: config.getEntityName,
    getEntityInitials: config.getEntityInitials,
    getEntityAvatar: config.getEntityAvatar,
    renderRowContextMenu: config.renderRowContextMenu,
    enableRowSelection: config.enableRowSelection,
    enableInlineEditing: config.enableInlineEditing,
    fillViewport: config.fillViewport,
    showRowNumbers: config.showRowNumbers,
    allowCustomColumns: config.allowCustomColumns,
  }), [
    config.getEntityId, config.getEntityName, config.getEntityInitials, config.getEntityAvatar,
    config.renderRowContextMenu, config.enableRowSelection, config.enableInlineEditing,
    config.fillViewport, config.showRowNumbers, config.allowCustomColumns,
  ]);

  // The row whose checkbox was clicked last: where a Shift-click range starts.
  const selectionAnchorRef = useRef<string | null>(null);

  const setRowSelected = useCallback((entityId: string, selected: boolean) => {
    selectionAnchorRef.current = entityId;
    setSelectedRows((prev) => {
      if (prev.has(entityId) === selected) return prev;
      const next = new Set(prev);
      if (selected) next.add(entityId);
      else next.delete(entityId);
      return next;
    });
  }, []);

  const selectRowRange = useCallback((entityId: string) => {
    const { filteredEntities: rows, config: latestConfig } = latestRef.current;
    const range = idsInRange(
      rows.map((row) => latestConfig.getEntityId(row)),
      selectionAnchorRef.current,
      entityId,
    );
    if (!range) return false;
    selectionAnchorRef.current = entityId;
    setSelectedRows((prev) => withRangeSelected(prev, range, !prev.has(entityId)));
    return true;
  }, []);

  const openRow = useCallback((entity: TEntity) => latestRef.current.actions.onRowClick?.(entity), []);
  const getEditValue = useCallback(() => latestRef.current.editValue, []);

  const rowContextValue = useMemo((): GridRowContextValue<TEntity> => ({
    config: rowConfig,
    setOpenPopover,
    setRowSelected,
    selectRowRange,
    updateRow,
    openRow,
    updateEntityField,
    updateCustomFieldValue,
    getEditValue,
  }), [
    rowConfig, setOpenPopover, setRowSelected, selectRowRange, updateRow, openRow,
    updateEntityField, updateCustomFieldValue, getEditValue,
  ]);

  return (
    <GridContext.Provider value={contextValue as unknown as GridContextValue<unknown>}>
      <GridRowContext.Provider value={rowContextValue as unknown as GridRowContextValue<unknown>}>
        {children}
      </GridRowContext.Provider>
    </GridContext.Provider>
  );
}

// Hook to use the grid context
export function useGridContext<TEntity>(): GridContextValue<TEntity> {
  const context = useContext(GridContext);
  if (!context) {
    throw new Error('useGridContext must be used within a GridProvider');
  }
  return context as GridContextValue<TEntity>;
}

/** What rows and cells take from the grid; see GridRowContextValue. */
export function useGridRowContext<TEntity>(): GridRowContextValue<TEntity> {
  const context = useContext(GridRowContext);
  if (!context) {
    throw new Error('useGridRowContext must be used within a GridProvider');
  }
  return context as GridRowContextValue<TEntity>;
}
