
import React, { useRef, useState, useEffect } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { gridRowHeight } from '../utils/row-height';
import { useGridContext } from '../context';
import { CellSelectionProvider } from '../cell-selection-context';
import { GridHeader } from './grid-header';
import { GridRow } from './grid-row';
import { GridFooter } from './grid-footer';
import { EmptyStateIllustration } from '@/components/entity-list';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { SPREADSHEET_EXTRA_COLUMNS } from '../spreadsheet';

interface GridTableProps {
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
  /** Set when the grid shows the members of a list: the empty state then points at the list, not the whole entity. */
  listName?: string;
  /** The search the rows were fetched with (the grid's `search` URL param). */
  activeSearch?: string;
  /** Clears that search; the empty state's "Clear filters" calls it. */
  onClearSearch?: () => void;
}

/** Lower-case entity nouns for the empty state; Person and Company come from the locale. */
function getEntityNouns(
  entityName: string,
  entityNamePlural: string | undefined,
  t: ReturnType<typeof useTranslations>,
) {
  if (entityName === 'Person') {
    return { singular: t('crm.entityGrid.personSingular'), plural: t('crm.entityGrid.personPlural') };
  }
  if (entityName === 'Company') {
    return { singular: t('crm.entityGrid.companySingular'), plural: t('crm.entityGrid.companyPlural') };
  }
  return { singular: entityName.toLowerCase(), plural: (entityNamePlural || `${entityName}s`).toLowerCase() };
}

interface GridEmptyMessageProps {
  isFiltered: boolean;
  listName?: string;
  onClearFilters: () => void;
  entityNameLower: string;
  entityNamePluralLower: string;
}

/** The empty state's text: no matches for the filters or search, an empty list, or no records yet. */
function GridEmptyMessage({
  isFiltered,
  listName,
  onClearFilters,
  entityNameLower,
  entityNamePluralLower,
}: Readonly<GridEmptyMessageProps>) {
  const t = useTranslations();
  const { config } = useGridContext();
  if (isFiltered) {
    return (
      <>
        <h3 className="text-[15px] font-semibold text-foreground mb-1.5 max-w-[320px]">
          {t('crm.entityGrid.noMatchesTitle', { entity: entityNamePluralLower })}
        </h3>
        <p className="text-sm text-muted-foreground max-w-[320px] leading-relaxed mb-5">
          {t('crm.entityGrid.noMatchesHint')}
        </p>
        <Button variant="outline" onClick={onClearFilters} className="h-8 text-sm px-3 shadow-none">
          {t('crm.entityGrid.clearFilters')}
        </Button>
      </>
    );
  }
  if (listName) {
    return (
      <h3 className="text-[15px] font-semibold text-foreground mb-1.5 max-w-[320px]">
        {config.entityName === 'Person' ? t('crm.listPage.emptyPeople') : t('crm.listPage.emptyCompanies')}
      </h3>
    );
  }
  return (
    <>
      <h3 className="text-[15px] font-semibold text-foreground mb-1.5">
        {config.emptyTitle ?? t('crm.entityGrid.emptyTitle', { entity: entityNamePluralLower })}
      </h3>
      <p className="text-sm text-muted-foreground max-w-[320px] leading-relaxed mb-5">
        {config.emptyHint ?? t('crm.entityGrid.emptyHint', { entity: entityNameLower })}
      </p>
    </>
  );
}

export function GridTable({ onLoadMore, hasMore, isFetchingMore, listName, activeSearch = '', onClearSearch }: Readonly<GridTableProps>) {
  const t = useTranslations();
  const { config, state, filteredEntities, calculateTableWidth, getVisibleColumns, actions, setFilters } = useGridContext();
  // An empty result of a filter or search is not an empty workspace: say so,
  // and offer to clear them instead of "Add your first …" (TASK-1463).
  const isFiltered = state.filters.length > 0 || activeSearch !== '';
  const clearFilters = () => {
    setFilters([]);
    if (activeSearch) onClearSearch?.();
  };
  const { selectedRows, optimisticUpdates, openPopover } = state;
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const [fillerRowCount, setFillerRowCount] = useState(50);

  // Infinite scroll via IntersectionObserver — fires even when content doesn't overflow.
  useEffect(() => {
    if (!onLoadMore || !hasMore || !loadMoreSentinelRef.current || !tableScrollRef.current) return;
    const sentinel = loadMoreSentinelRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !isFetchingMore) {
          onLoadMore();
        }
      },
      { root: tableScrollRef.current, rootMargin: '200px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [onLoadMore, hasMore, isFetchingMore, filteredEntities.length]);

  const isSpreadsheet = config.fillViewport;
  const ROW_HEIGHT = isSpreadsheet ? 21 : gridRowHeight();
  const HEADER_HEIGHT = isSpreadsheet ? 21 : 40;

  // Calculate filler rows to fill the viewport
  useEffect(() => {
    if (!config.fillViewport || !tableScrollRef.current) return;

    const updateFillerCount = () => {
      if (!tableScrollRef.current) return;
      const viewportHeight = tableScrollRef.current.clientHeight;
      const dataRowsHeight = filteredEntities.length * ROW_HEIGHT;
      const availableHeight = viewportHeight - HEADER_HEIGHT;
      const minEmptyRows = Math.max(0, Math.ceil((availableHeight - dataRowsHeight) / ROW_HEIGHT));
      // Always show at least 20 extra empty rows beyond the viewport
      setFillerRowCount(Math.max(minEmptyRows, 20));
    };

    updateFillerCount();
    const observer = new ResizeObserver(updateFillerCount);
    observer.observe(tableScrollRef.current);
    return () => observer.disconnect();
  }, [config.fillViewport, filteredEntities.length, HEADER_HEIGHT, ROW_HEIGHT]);

  const visibleColumns = getVisibleColumns();
  const showRowNumbers = config.showRowNumbers;
  const isEmpty = filteredEntities.length === 0 && !isFetchingMore && !config.fillViewport;

  // A horizontal scrollbar takes its height out of this container, which lifts
  // the sticky footer by that much. Publish the height on the grid root so the
  // selection bar floating above the footer keeps the same gap to it on
  // systems where scrollbars take up space as on those where they overlay.
  useEffect(() => {
    const scroller = tableScrollRef.current;
    const root = scroller?.parentElement;
    if (!scroller || !root) return;
    const publish = () => {
      root.style.setProperty(
        '--grid-hscrollbar-height',
        `${scroller.offsetHeight - scroller.clientHeight}px`,
      );
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--grid-hscrollbar-height');
    };
  }, [isEmpty]);
  const { singular: entityNameLower, plural: entityNamePluralLower } = getEntityNouns(config.entityName, config.entityNamePlural, t);

  if (isEmpty) {
    return (
      <div
        ref={tableScrollRef}
        className="flex-1 bg-background min-h-0 flex flex-col"
      >
        <table
          className="border-collapse"
          style={{
            tableLayout: 'fixed',
            width: '100%',
            minWidth: `${calculateTableWidth() + (showRowNumbers ? 46 : 0)}px`,
          }}
        >
          <GridHeader />
        </table>
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
          <EmptyStateIllustration>
            <svg width="140" height="100" viewBox="0 0 140 100" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect x="8" y="8" width="124" height="80" className="fill-white dark:fill-white/[0.03] stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="8" y1="24" x2="132" y2="24" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="8" y1="40" x2="132" y2="40" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="8" y1="56" x2="132" y2="56" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="8" y1="72" x2="132" y2="72" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="39" y1="8" x2="39" y2="88" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="70" y1="8" x2="70" y2="88" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
              <line x1="101" y1="8" x2="101" y2="88" className="stroke-gray-200/90 dark:stroke-white/15" strokeWidth="0.75" />
            </svg>
          </EmptyStateIllustration>
          <GridEmptyMessage
            isFiltered={isFiltered}
            listName={listName}
            onClearFilters={clearFilters}
            entityNameLower={entityNameLower}
            entityNamePluralLower={entityNamePluralLower}
          />
          {actions.onCreateEntity && !isFiltered && (
            <Button
              onClick={actions.onCreateEntity}
              className="h-8 text-sm px-3 gap-1.5 shadow-none"
            >
              <Plus className="h-4 w-4" />
              {t('crm.entityGrid.newEntity', { entity: entityNameLower })}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const rowNumbersWidth = showRowNumbers ? 46 : 0;

  return (
    <CellSelectionProvider entities={filteredEntities}>
    <div
      ref={tableScrollRef}
      className="flex-1 bg-background min-h-0 scroll-smooth md:scroll-auto flex flex-col [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar:horizontal]:h-0 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/30 [&::-webkit-scrollbar-track]:bg-transparent"
      style={{
        // `scroll`, not `auto`: where scrollbars take up space, a horizontal
        // one that only appears once the table overflows (a side panel opens,
        // a column is added) lifts the sticky footer and everything placed
        // against it. Always reserving its strip keeps them still, the same
        // way `scrollbarGutter` does for the vertical scrollbar.
        overflowX: 'scroll',
        overflowY: 'auto',
        scrollbarGutter: 'stable',
      }}
    >
      <table
        className="border-collapse flex-shrink-0 select-none"
        style={{
          tableLayout: 'fixed',
          width: isSpreadsheet ? `${calculateTableWidth() + rowNumbersWidth + 8 * 100}px` : '100%',
          minWidth: isSpreadsheet ? undefined : `${calculateTableWidth() + rowNumbersWidth}px`,
        }}
      >
        <GridHeader />
        <tbody className="bg-background">
          {/* Each row gets only its own slice of the grid state, so a change
              re-renders just the rows it touches (GridRow is memoised). */}
          {filteredEntities.map((entity, index) => {
            const entityId = config.getEntityId(entity);
            return (
              <GridRow
                key={entityId}
                entity={entity}
                rowIndex={index + 1}
                columns={visibleColumns}
                isSelected={selectedRows.has(entityId)}
                optimisticUpdate={optimisticUpdates[entityId]}
                openPopoverFieldId={openPopover?.rowId === entityId ? openPopover.fieldId : null}
              />
            );
          })}

          {/* Empty filler rows for spreadsheet mode */}
          {config.fillViewport && Array.from({ length: fillerRowCount }, (_, i) => filteredEntities.length + i + 1).map((rowNum) => {
            return (
              <tr key={`empty-${rowNum}`} className="border-b border-border" style={{ height: `${ROW_HEIGHT}px` }}>
                {showRowNumbers && (
                  <td
                    className="border-r border-border bg-muted/30 text-center text-xs text-muted-foreground select-none"
                    style={{ width: 46, height: ROW_HEIGHT, padding: 0 }}
                  >
                    {rowNum}
                  </td>
                )}
                {visibleColumns.map((col) => (
                  <td
                    key={col.id}
                    className="border-r border-border cursor-cell"
                    style={{ height: ROW_HEIGHT, padding: 0 }}
                    onClick={() => actions.onCreateEntity?.()}
                  />
                ))}
                {/* Extra empty columns matching header */}
                {SPREADSHEET_EXTRA_COLUMNS.map((slot) => (
                  <td key={`empty-col-${slot}`} className="border-r border-border" style={{ width: 100, height: ROW_HEIGHT, padding: 0 }} />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {onLoadMore && hasMore && <div ref={loadMoreSentinelRef} aria-hidden className="h-0 w-full flex-shrink-0" />}
      {isFetchingMore && (
        <div className="flex items-center justify-center py-4 flex-shrink-0">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}
      {/* Vertical spacer — when there aren't enough data rows to fill the
          scroll container, this expands to push the calculation footer down
          to the bottom of the visible area. With many rows it collapses to
          0 height and the footer (sticky bottom-0) hovers over the data as
          before. */}
      <div className="flex-1 min-h-0" />
      <GridFooter />
    </div>
    </CellSelectionProvider>
  );
}
