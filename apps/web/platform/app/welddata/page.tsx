import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@weldsuite/ui/components/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { SearchIconButton } from '@/components/entity-grid';
import {
  useInfiniteSearchLeads,
  type InfiniteSearchParams,
} from '@/hooks/queries/use-welddata-queries';
import { FilterPanel, type FilterValues } from './components/filter-panel';
import { filtersForKind } from './lib/filters-catalog';
import { WelddataSearchGrid, type WelddataSearchState } from './components/welddata-search-grid';

type Kind = 'person' | 'company';

/**
 * Loading additional result pages requires a paid Lemlist plan. The plan now
 * supports it, so infinite scroll is on — EntityGrid's sentinel auto-loads the
 * next page as the user scrolls. Results are KV-cached server-side, so paging
 * back and forth doesn't re-hit the Lemlist rate limit.
 */
const INFINITE_SCROLL_ENABLED = true;

export default function WelddataFindLeadsPage() {
  const t = useTranslations();
  const { t: tr } = useI18n();
  const [kind, setKind] = useState<Kind>('person');
  const [keyword, setKeyword] = useState('');
  const [filters, setFilters] = useState<FilterValues>({});
  const [excludeListIds, setExcludeListIds] = useState<string[]>([]);
  // Below 1024px there is no room for the filters beside the results.
  const narrow = useMediaQuery('(max-width: 1023px)');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [submitted, setSubmitted] = useState<InfiniteSearchParams | null>(null);

  const search = useInfiniteSearchLeads(submitted);
  const { data: searchData, isError, errorUpdatedAt, fetchNextPage, hasNextPage, isFetchingNextPage } = search;

  const definitions = useMemo(() => filtersForKind(kind, tr), [kind, tr]);
  const rows = useMemo(() => searchData?.pages.flatMap((p) => p.rows) ?? [], [searchData]);
  const totalCount = searchData?.pages[0]?.total ?? 0;
  const hasSearched = submitted !== null;
  let searchState: WelddataSearchState = 'idle';
  if (search.isFetching) searchState = 'searching';
  else if (isError) searchState = 'failed';
  else if (hasSearched) searchState = 'done';

  // A search must be scoped by at least one filter (the keyword box counts —
  // it becomes a keyword filter server-side). An unfiltered search is blocked.
  const activeFilters = useMemo(
    () =>
      Object.entries(filters)
        .filter(([, v]) => v.length > 0)
        .map(([filterId, values]) => ({ filterId, values })),
    [filters],
  );
  const canSearch = activeFilters.length > 0 || keyword.trim().length > 0;

  // Surface search failures, each failed attempt anew: the same search can fail twice.
  useEffect(() => {
    if (isError) toast.error(t('welddata.toasts.searchFailed'));
  }, [isError, errorUpdatedAt, t]);

  // Infinite scroll is driven by EntityGrid's own sentinel; only wire it up
  // when enabled (paid Lemlist plan).
  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  function runSearch() {
    if (!canSearch) {
      toast.error(t('welddata.search.filterRequired'));
      return;
    }
    setFiltersOpen(false);
    const next: InfiniteSearchParams = {
      kind,
      filters: activeFilters,
      keyword: keyword || undefined,
      // Max page size (schema cap) — fewer pages means fewer Lemlist requests.
      size: 100,
      excludeListIds: excludeListIds.length ? excludeListIds : undefined,
    };
    // Nothing changed since the last search: run it again, as asked.
    if (JSON.stringify(next) === JSON.stringify(submitted)) void search.refetch();
    else setSubmitted(next);
  }

  function switchKind(next: Kind) {
    setKind(next);
    setFilters({});
    // Lists are kind-specific, so a person-list exclusion can't carry to a
    // company search.
    setExcludeListIds([]);
    setSubmitted(null);
  }

  const filterCount = activeFilters.length + (excludeListIds.length > 0 ? 1 : 0);
  const filterPanel = (
    <FilterPanel
      definitions={definitions}
      values={filters}
      onChange={(filterId, values) => setFilters((prev) => ({ ...prev, [filterId]: values }))}
      onClear={() => {
        setFilters({});
        setExcludeListIds([]);
      }}
      kind={kind}
      onKindChange={switchKind}
      excludeListIds={excludeListIds}
      onExcludeListIdsChange={setExcludeListIds}
    />
  );
  const searchButton = (
    <Button className="h-8 shrink-0" onClick={runSearch} disabled={search.isFetching || !canSearch}>
      {search.isFetching && !isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" />}
      {t('welddata.search.run')}
    </Button>
  );
  const resultsCount = hasSearched && rows.length > 0 && (
    <span className="font-mono text-[13px] text-muted-foreground whitespace-nowrap">
      {t('welddata.search.resultsCount', { count: totalCount })}
    </span>
  );

  return (
    <div className="flex h-full">
      {/* Filters: beside the results where both fit, else in a sheet. */}
      {!narrow && (
        <aside className="w-[320px] shrink-0 border-r p-4 pr-3 overflow-y-auto [scrollbar-gutter:stable] xl:w-[400px]">
          {filterPanel}
        </aside>
      )}
      {narrow && (
        <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
          {/* `data-fullscreen-dialog`: the phone header steps aside, as it would cover the title and Close. */}
          <SheetContent side="left" className="w-full gap-0 sm:max-w-md" data-fullscreen-dialog="">
            <SheetHeader className="border-b">
              <SheetTitle>{t('welddata.search.filters')}</SheetTitle>
              <SheetDescription className="sr-only">{t('welddata.search.searchPrompt')}</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{filterPanel}</div>
            <SheetFooter className="border-t">{searchButton}</SheetFooter>
          </SheetContent>
        </Sheet>
      )}

      {/* Results */}
      <div className="flex-1 min-w-0 flex flex-col">
        {narrow && (
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
            <Button variant="outline" className="h-8" onClick={() => setFiltersOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" />
              {t('welddata.search.filters')}
              {filterCount > 0 && <span className="tabular-nums text-muted-foreground">({filterCount})</span>}
            </Button>
            <Input
              type="search"
              enterKeyHint="search"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') runSearch();
              }}
              placeholder={t('welddata.search.placeholder')}
              aria-label={t('welddata.search.placeholder')}
              className="h-8 min-w-24 flex-1"
            />
            {searchButton}
            {resultsCount}
          </div>
        )}
        <div className="flex-1 min-h-0">
          <WelddataSearchGrid
            // Remount on kind change to reset the grid; the toolbar carries the
            // server-search bar so it shares a single row with Sort/View.
            rows={rows}
            state={searchState}
            kind={kind}
            onLoadMore={INFINITE_SCROLL_ENABLED ? handleLoadMore : undefined}
            hasMore={INFINITE_SCROLL_ENABLED && hasNextPage}
            isFetchingMore={isFetchingNextPage}
            toolbarActions={
              narrow ? undefined : (
                <div className="flex items-center gap-2">
                  {resultsCount && <span className="mr-2">{resultsCount}</span>}
                  <SearchIconButton
                    value={keyword}
                    onChange={setKeyword}
                    onSubmit={runSearch}
                    placeholder={t('welddata.search.placeholder')}
                  />
                  {searchButton}
                </div>
              )
            }
          />
        </div>
      </div>
    </div>
  );
}
