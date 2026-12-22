import { useState } from 'react';
import { AlertCircle, Crosshair, Loader2, Pencil, RefreshCw, Unplug } from 'lucide-react';
import type { SheetDataSource } from '@weldsuite/app-api-client/schemas/sheets';
import { SHEET_DATA_REFRESH } from '@weldsuite/app-api-client/schemas/sheets';
import { DropdownMenuItem, DropdownMenuSeparator } from '@weldsuite/ui/components/dropdown-menu';
import { PanelEntityList, type ActiveFilter, type ColumnDef } from '@/components/panel-entity-list';
import { TabEmptyIllustration, TAB_EMPTY_STATE_TABLE_CLASS } from '@/components/objects/_shared/tab-empty-state';
import { formatShortDate, getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { SheetDrawing } from '../sheet-drawing';

/** A connected table as the panel shows it. */
export interface TableRow {
  id: string;
  source: SheetDataSource;
  /** What it lists ("Companies"). */
  name: string;
  /** Where it sits ("Companies!A1:E6"), or null before its first refresh reaches the sheet. */
  place: string | null;
  /** Just connected: its tab is on its way over the room. */
  placing: boolean;
  /** Who connected it; undefined when that person is not in the workspace. */
  by: string | undefined;
  /** Being refreshed now. */
  busy: boolean;
}

export interface TableActions {
  onRefresh: (row: TableRow) => void;
  /** Unset in the table's own view, which is where it is edited. */
  onEdit?: (row: TableRow) => void;
  onShow: (row: TableRow) => void;
  onRemove: (row: TableRow) => void;
}

/** A filter fills the bar's 368px: the search box and the button go on a second row, and more filters under each other. */
const FILTERED_BAR_CLASS =
  'h-auto min-h-[53px] flex-wrap gap-y-2 py-2.5 [&>:first-child]:max-w-full [&>:first-child>div]:flex-wrap [&>:last-child]:ml-auto';

/** The time for today, the date for any other day. */
function shortWhen(iso: string, language: Parameters<typeof getIntlLocale>[0]): string {
  const date = new Date(iso);
  if (date.toDateString() !== new Date().toDateString()) return formatShortDate(date, language);
  return new Intl.DateTimeFormat(getIntlLocale(language), { timeStyle: 'short' }).format(date);
}

function matches(row: TableRow, filter: ActiveFilter): boolean {
  if (!filter.value) return true;
  const value = filter.field === 'refresh' ? row.source.refresh : row.source.objectType;
  return (value === filter.value) === (filter.operator !== 'is not');
}

/** The entries of a table's menu, in its row and in the header of its own view. */
export function TableMenuItems({ row, canEdit, actions }: Readonly<{ row: TableRow; canEdit: boolean; actions: TableActions }>) {
  const td = useI18n().t.weldsheets.dataSources;
  return (
    <>
      {canEdit && (
        <DropdownMenuItem disabled={row.busy} onSelect={() => actions.onRefresh(row)}>
          <RefreshCw className="mr-0.5 h-4 w-4" />
          {td.refreshNow}
        </DropdownMenuItem>
      )}
      {canEdit && actions.onEdit && (
        <DropdownMenuItem onSelect={() => actions.onEdit?.(row)}>
          <Pencil className="mr-0.5 h-4 w-4" />
          {td.edit}
        </DropdownMenuItem>
      )}
      {row.place && (
        <DropdownMenuItem onSelect={() => actions.onShow(row)}>
          <Crosshair className="mr-0.5 h-4 w-4" />
          {td.goTo}
        </DropdownMenuItem>
      )}
      {canEdit && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => actions.onRemove(row)}
            className="text-red-600 hover:!bg-red-50 hover:!text-red-600 dark:text-red-400 dark:hover:!bg-red-950 dark:hover:!text-red-400"
          >
            <Unplug className="mr-0.5 h-4 w-4 text-red-500" />
            {td.disconnect}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

/** What the list is narrowed to; the panel keeps it while a table's own view is open. */
export function useTableSearch() {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  return { query, setQuery, filters, setFilters };
}

/** The sheet's connected tables, laid out as the Tasks tab of a record's panel. */
export function DataSourceList({
  rows,
  loading,
  error,
  canEdit,
  search,
  actions,
  onOpen,
  onAdd,
}: Readonly<{
  rows: TableRow[];
  loading: boolean;
  error: Error | null;
  canEdit: boolean;
  search: ReturnType<typeof useTableSearch>;
  actions: TableActions;
  onOpen: (row: TableRow) => void;
  /** Unset for a viewer, and for an editor who can read none of the records a sheet lists. */
  onAdd?: () => void;
}>) {
  const { t, language } = useI18n();
  const td = t.weldsheets.dataSources;
  const text = search.query.trim().toLowerCase();
  const shown = rows.filter(
    (row) =>
      [row.name, row.place, row.by].some((value) => value?.toLowerCase().includes(text)) &&
      search.filters.every((filter) => matches(row, filter)),
  );
  const twice = (row: TableRow) => rows.some((other) => other.id !== row.id && other.name === row.name);

  const columns: ColumnDef<TableRow>[] = [
    {
      id: 'table',
      header: td.table,
      width: 'flex-1 min-w-0',
      render: (row) => (
        <div className="flex min-w-0 items-center gap-1.5">
          {row.source.lastError && (
            <>
              <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
              <span className="sr-only">{td.errors[row.source.lastError]}</span>
            </>
          )}
          <span className="truncate font-medium text-foreground">{row.name}</span>
          {/* Two tables of the same records are told apart by where they are. */}
          {row.place && twice(row) && <span className="truncate text-xs text-muted-foreground">{row.place}</span>}
        </div>
      ),
    },
    {
      id: 'records',
      header: td.records,
      width: 'w-16 shrink-0',
      render: (row) => <span className="tabular-nums">{row.source.rowCount}</span>,
    },
    {
      id: 'refreshed',
      header: td.lastRefreshed,
      width: 'w-[72px] shrink-0',
      render: (row) => {
        if (row.busy) return <Loader2 role="img" aria-label={td.refreshing} className="size-4 animate-spin text-muted-foreground" />;
        const at = row.source.lastRefreshedAt;
        return <span className="whitespace-nowrap tabular-nums">{at ? shortWhen(at, language) : '—'}</span>;
      },
    },
  ];

  const objects = [...new Set(rows.map((row) => row.source.objectType))];
  return (
    <PanelEntityList<TableRow>
      items={shown}
      isLoading={loading}
      error={error}
      columns={columns}
      onRowClick={onOpen}
      rowMenu={(row) => (canEdit || row.place ? <TableMenuItems row={row} canEdit={canEdit} actions={actions} /> : null)}
      filters={[
        { field: 'object', label: td.records, options: objects.map((value) => ({ value, label: t.sheetData.objects[value] })) },
        { field: 'refresh', label: td.refresh, options: SHEET_DATA_REFRESH.map((value) => ({ value, label: td.refreshModes[value] })) },
      ]}
      activeFilters={search.filters}
      onFiltersChange={search.setFilters}
      searchQuery={search.query}
      onSearchChange={search.setQuery}
      searchPlaceholder={td.search}
      createButton={onAdd && { label: td.addTable, onClick: onAdd }}
      topBarClassName={search.filters.length > 0 ? FILTERED_BAR_CLASS : undefined}
      emptyStateClassName={TAB_EMPTY_STATE_TABLE_CLASS}
      emptyState={{
        icon: (
          <TabEmptyIllustration>
            <SheetDrawing />
          </TabEmptyIllustration>
        ),
        title: td.emptyTitle,
        description: canEdit && !onAdd ? td.noObjects : td.emptyDescription,
        action: onAdd && { label: td.addTable, onClick: onAdd },
      }}
      noResultsState={{ title: td.noResults, description: td.noResultsHint }}
    />
  );
}
