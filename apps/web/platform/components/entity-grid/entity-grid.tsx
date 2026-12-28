
import React, { useRef, useState, useEffect, useCallback } from 'react';
import { DesktopStatusBar } from '@/components/desktop/desktop-status-bar';
import { desktopChrome } from '@/lib/desktop-chrome';
import { useRouter, useSearchParams } from '@/lib/router';
import { GridProvider, useGridContext } from './context';
import {
  GridToolbar,
  GridTable,
  GridSelectionBar,
  GridPagination,
} from './components';
import { EntityGridProps, GridExportView, GridSortConfig } from './types';
import { writeStoredGridSort } from './use-persisted-grid-sort';
import {
  useObjectPanelNavigationReporter,
  type ObjectPanelListNavigation,
} from '@/components/object-panel/use-object-panel-navigation';

/** The toolbar reads the grid's context, which does not know the entity type. */
type GridToolbarExport = ((view: GridExportView<unknown>) => Promise<void>) | undefined;

export function EntityGrid<TEntity>({
  config,
  actions,
  entities,
  pagination,
  searchParams,
  listName,
  availableLists = [],
  onLoadMore,
  hasMore,
  isFetchingMore,
  hideToolbar,
  hideToolbarSearch,
  hideToolbarFilter,
  toolbarActions,
  persistSort,
  objectPanel,
}: Readonly<EntityGridProps<TEntity>>) {
  const router = useRouter();
  const searchParamsHook = useSearchParams();
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Search state initialized from URL
  const [searchValue, setSearchValue] = useState(searchParams?.search || '');

  // Sync search state when URL params change externally
  useEffect(() => {
    setSearchValue(searchParams?.search || '');
  }, [searchParams?.search]);

  // Sort — synced to the `sort`/`sortDir` URL params the same way search is,
  // so a paginated grid (which only ever holds one fetched page) can ask its
  // caller to re-fetch the whole result set in the new order rather than
  // reordering just the visible rows.
  const sortField = searchParams?.sort || null;
  const sortDirection = (searchParams?.sortDir as 'asc' | 'desc' | undefined) || null;
  const initialSort: GridSortConfig = { field: sortField, direction: sortField ? sortDirection : null };

  const sortStorageName = config.gridViewName || config.entityName.toLowerCase();
  const handleSortChange = useCallback((sort: GridSortConfig) => {
    // Written before the URL changes so the page never re-reads a stale pick.
    if (persistSort) writeStoredGridSort(sortStorageName, sort);
    const params = new URLSearchParams(searchParamsHook?.toString() || '');
    if (sort.field) {
      params.set('sort', sort.field);
      if (sort.direction) params.set('sortDir', sort.direction);
      else params.delete('sortDir');
    } else {
      params.delete('sort');
      params.delete('sortDir');
    }
    router.push(`?${params.toString()}`);
  }, [router, searchParamsHook, persistSort, sortStorageName]);

  // Debounced search that updates URL params
  const handleSearchChange = useCallback((value: string) => {
    setSearchValue(value);

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    searchTimeoutRef.current = setTimeout(() => {
      const params = new URLSearchParams(searchParamsHook?.toString() || '');
      if (value) {
        params.set('search', value);
      } else {
        params.delete('search');
      }
      params.delete('page');
      // Replaced, not added: Back leaves the list instead of undoing the search letter by letter.
      router.replace(`?${params.toString()}`);
    }, 300);
  }, [router, searchParamsHook]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, []);

  // Handle page navigation
  const handlePageChange = (page: number) => {
    const params = new URLSearchParams(searchParamsHook?.toString() || '');
    params.set('page', page.toString());
    router.push(`?${params.toString()}`);
  };

  // Use the config's own plural (e.g. "Companies", "People") rather than
  // naively appending "s" to the singular name, which mangled irregular
  // plurals ("Search companys..."). A translated placeholder wins.
  const entityPlural = (config.entityNamePlural || `${config.entityName}s`).toLowerCase();
  const searchPlaceholder = config.searchPlaceholder ?? `Search ${entityPlural}...`;

  return (
    <GridProvider
      config={config}
      actions={actions}
      entities={entities}
      pagination={pagination}
      initialSort={initialSort}
      onSortChange={handleSortChange}
    >
      {objectPanel && (
        <GridObjectPanelNavigation
          objectPanel={objectPanel}
          hasMore={hasMore}
          onLoadMore={onLoadMore}
        />
      )}
      <div
        data-testid="entity-grid"
        data-testid-entity={config.entityName.toLowerCase()}
        className="flex flex-col bg-background relative h-full overflow-hidden"
      >
        {/* Toolbar */}
        {!hideToolbar && (
          <GridToolbar
            onCreateEntity={actions.onCreateEntity}
            onImport={actions.onImport}
            onExportCSV={actions.onExportCSV as GridToolbarExport}
            onExportExcel={actions.onExportExcel as GridToolbarExport}
            createButtonLabel={config.createButtonLabel ?? `New ${config.entityName.toLowerCase()}`}
            searchValue={searchValue}
            onSearchChange={hideToolbarSearch ? undefined : handleSearchChange}
            searchPlaceholder={searchPlaceholder}
            hideFilter={hideToolbarFilter}
            extraActions={toolbarActions}
          />
        )}

        {/* Table — GridFooter is rendered inside the table's scroll container
            (sticky bottom) so the calculation row scrolls horizontally with
            the table natively, eliminating the JS scroll-sync lag and the
            scroll-width drift at the right edge. */}
        <GridTable
          onLoadMore={onLoadMore}
          hasMore={hasMore}
          isFetchingMore={isFetchingMore}
          listName={listName}
          activeSearch={searchParams?.search ?? ''}
          onClearSearch={() => handleSearchChange('')}
        />

        {/* Selection Bar */}
        <GridSelectionBarWrapper
          availableLists={availableLists}
          actions={actions}
          listName={listName}
        />

        {/* Pagination (hidden when using infinite scroll) */}
        {!onLoadMore && pagination && pagination.totalPages > 1 && (
          <GridPagination onPageChange={handlePageChange} />
        )}

        {desktopChrome() && <GridStatusBar hasMore={hasMore} />}
      </div>
    </GridProvider>
  );
}

/** The desktop app's status line: how many rows, and how many are selected. */
function GridStatusBar({ hasMore = false }: Readonly<{ hasMore?: boolean }>) {
  const { config, entities, filteredEntities, pagination, state } = useGridContext();
  // The toolbar's own filters only see the rows loaded so far.
  const filtered = filteredEntities.length < entities.length;
  const total = filtered ? undefined : (pagination?.totalCount ?? pagination?.total);
  return (
    <DesktopStatusBar
      count={total ?? filteredEntities.length}
      more={total === undefined && hasMore}
      selected={state.selectedRows.size}
      noun={config.statusNoun}
    />
  );
}

// Registers the rows as shown (after the toolbar filters) as the previous /
// next order of the panel a row opens.
function GridObjectPanelNavigation<TEntity>({
  objectPanel,
  hasMore,
  onLoadMore,
}: Readonly<{
  objectPanel: ObjectPanelListNavigation<TEntity>;
  hasMore?: boolean;
  onLoadMore?: () => void;
}>) {
  const { filteredEntities } = useGridContext<TEntity>();
  const report = useObjectPanelNavigationReporter<TEntity>({
    ...objectPanel,
    hasMore,
    loadMore: onLoadMore,
  });
  useEffect(() => {
    report(filteredEntities);
  }, [report, filteredEntities]);
  return null;
}

// Wrapper component for selection bar to access context
function GridSelectionBarWrapper<TEntity>({
  availableLists,
  actions,
  listName,
}: Readonly<{
  availableLists: Array<{ id: string; title: string; color: string }>;
  actions: EntityGridProps<TEntity>['actions'];
  listName?: string;
}>) {
  const { state, setSelectedRows, setIsDeleting } = useGridContext<TEntity>();
  const { selectedRows, isDeleting } = state;

  const handleAddToList = async (listId: string) => {
    if (actions.onAddToList) {
      const ids = Array.from(selectedRows);
      await actions.onAddToList(ids, listId);
      setSelectedRows(new Set());
    }
  };

  const handleSendEmail = () => {
    if (actions.onSendEmail) {
      const ids = Array.from(selectedRows);
      actions.onSendEmail(ids);
    }
  };

  const handleBulkEdit = () => {
    if (actions.onBulkEdit) {
      const ids = Array.from(selectedRows);
      actions.onBulkEdit(ids, () => setSelectedRows(new Set()));
    }
  };

  const handleBulkDelete = async () => {
    if (actions.onBulkDelete) {
      setIsDeleting(true);
      try {
        const ids = Array.from(selectedRows);
        await actions.onBulkDelete(ids);
        setSelectedRows(new Set());
      } finally {
        setIsDeleting(false);
      }
    }
  };

  const customActions = actions.bulkActions?.map((action) => ({
    id: action.id,
    label: action.label,
    icon: action.icon,
    onClick: () => action.onAction(Array.from(selectedRows), () => setSelectedRows(new Set())),
  }));

  return (
    <GridSelectionBar
      availableLists={availableLists}
      onAddToList={actions.onAddToList ? handleAddToList : undefined}
      onSendEmail={actions.onSendEmail ? handleSendEmail : undefined}
      onBulkEdit={actions.onBulkEdit ? handleBulkEdit : undefined}
      onBulkDelete={actions.onBulkDelete ? handleBulkDelete : undefined}
      describeBulkDelete={
        actions.describeBulkDelete ? () => actions.describeBulkDelete?.(Array.from(selectedRows)) ?? Promise.resolve(null) : undefined
      }
      customActions={customActions}
      isDeleting={isDeleting}
      listName={listName}
    />
  );
}
