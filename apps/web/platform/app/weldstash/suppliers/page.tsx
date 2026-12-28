import { Suspense, useMemo, useCallback } from 'react';
import { useRouter, useSearchParams } from '@/lib/router';
import { useDebounce } from '@/hooks/use-debounce';
import { StashListSkeleton } from '@/app/weldstash/skeletons';
import {
  useInfiniteWeldstashSuppliers,
  type WmsSupplier,
} from '@/hooks/queries/use-weldstash-queries';
import { SuppliersList } from './components/suppliers-list';

function SuppliersPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams.get('search') || '';
  // The input stays bound to the URL value so typing feels immediate; only the
  // value that forms the infinite-query key is debounced, so a search costs one
  // request per pause instead of one per keystroke plus a cache entry each.
  const debouncedSearch = useDebounce(search, 300);
  const status = searchParams.get('status') || undefined;

  const setSearch = useCallback(
    (value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set('search', value);
      else params.delete('search');
      const qs = params.toString();
      const query = qs ? `?${qs}` : '';
      router.replace(`/weldstash/suppliers${query}`);
    },
    [router, searchParams],
  );

  const filters = useMemo(() => {
    const f: { limit: number; search?: string; status?: string } = { limit: 50 };
    if (debouncedSearch) f.search = debouncedSearch;
    if (status) f.status = status;
    return f;
  }, [debouncedSearch, status]);

  const {
    data: infiniteData,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteWeldstashSuppliers(filters);

  const rows = useMemo<WmsSupplier[]>(
    () => infiniteData?.pages.flatMap((p) => p.data ?? []) ?? [],
    [infiniteData],
  );

  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <SuppliersList
      suppliers={rows}
      isLoading={isLoading}
      // A failed reload or next page keeps the rows on screen.
      error={infiniteData ? null : error}
      onRetry={() => void refetch()}
      search={search}
      onSearchChange={setSearch}
      onLoadMore={handleLoadMore}
      hasMore={!!hasNextPage}
      isFetchingMore={isFetchingNextPage}
    />
  );
}

export default function WeldStashSuppliersPage() {
  return (
    <Suspense fallback={<StashListSkeleton />}>
      <SuppliersPageContent />
    </Suspense>
  );
}
