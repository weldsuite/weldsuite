/**
 * Categories list.
 *
 * Two sources, picked by whether a search is active:
 *
 * - **No search** → `/categories/tree`, flattened depth-first, so parents sit
 *   directly above their children and the name column can indent by depth.
 *   The tree endpoint returns the whole forest, so there is nothing to page.
 * - **Searching** → the flat cursor-paged `/categories` list. A match set is
 *   not a tree — indenting a child whose parent didn't match would imply a
 *   nesting the visible rows don't contain — so hierarchy is off there.
 */

import { Suspense, useMemo, useCallback } from 'react';
import { useRouter, useSearchParams } from '@/lib/router';
import { useDebounce } from '@/hooks/use-debounce';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import {
  useInfiniteCommerceCategories,
  useCommerceCategoryTree,
  type CommerceCategory,
} from '@/hooks/queries/use-commerce-queries';
import { flattenCategoryTree } from '../lib/categories';
import { CategoriesList } from './components/categories-list';
import { ProductsTabs } from '../products/components/products-tabs';

function CategoriesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams.get('search') || '';
  const debouncedSearch = useDebounce(search, 300);
  const isSearching = debouncedSearch.length > 0;

  const setSearch = useCallback(
    (value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set('search', value);
      else params.delete('search');
      const qs = params.toString();
      const query = qs ? `?${qs}` : '';
      router.replace(`/weldcommerce/categories${query}`);
    },
    [router, searchParams],
  );

  const treeQuery = useCommerceCategoryTree();
  const searchQuery = useInfiniteCommerceCategories(
    useMemo(() => ({ limit: 50, search: debouncedSearch }), [debouncedSearch]),
    isSearching,
  );

  const treeRows = useMemo(() => flattenCategoryTree(treeQuery.data?.data ?? []), [treeQuery.data]);
  const searchRows = useMemo<CommerceCategory[]>(
    () => searchQuery.data?.pages.flatMap((p) => p.data ?? []) ?? [],
    [searchQuery.data],
  );

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = searchQuery;
  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-[49px] shrink-0 items-center border-b px-4 py-2">
        <ProductsTabs value="categories" />
      </div>
      <div className="min-h-0 flex-1">
    <CategoriesList
      categories={isSearching ? searchRows : treeRows}
      isLoading={isSearching ? searchQuery.isLoading : treeQuery.isLoading}
      search={search}
      onSearchChange={setSearch}
      showHierarchy={!isSearching}
      onLoadMore={isSearching ? handleLoadMore : undefined}
      hasMore={isSearching && !!hasNextPage}
      isFetchingMore={isSearching && isFetchingNextPage}
    />
      </div>
    </div>
  );
}

export default function CommerceCategoriesPage() {
  return (
    <Suspense fallback={<CommerceListSkeleton />}>
      <CategoriesPageContent />
    </Suspense>
  );
}
