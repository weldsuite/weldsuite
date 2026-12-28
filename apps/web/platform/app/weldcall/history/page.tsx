import { useCallback, useMemo, useState } from 'react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useInfiniteVoipCalls } from '@/hooks/queries/use-voip-calls-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useSearchParams } from '@/lib/router';
import { CallHistoryList } from '../call-history-list';
import { useCallNumbers } from '../components/use-call-numbers';
import { CallHistorySkeleton } from '../skeletons';

export default function CallHistoryPage() {
  const t = useTranslations();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(searchParams.get('search') ?? '');

  useBreadcrumbs([
    { label: 'WeldCall', href: '/weldcall' },
    { label: t('sweep.miscB.history') },
  ]);

  // The numbers are for the dialer: the calls don't wait for them.
  const numbers = useCallNumbers();
  const { data, isPending, isError, refetch, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } =
    useInfiniteVoipCalls({
      search: useDebounce(search, 300),
      direction: (searchParams.get('direction') as 'inbound' | 'outbound' | null) ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
  const calls = useMemo(() => data?.pages.flatMap((page) => page.data) ?? [], [data]);
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);

  // Without calls, whether there is a number decides what the empty page says.
  if (isPending || (calls.length === 0 && !search && !isError && numbers.isPending)) {
    return <CallHistorySkeleton />;
  }

  if (isError && !data) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden subtle-scrollbar">
      <CallHistoryList
        calls={calls}
        voipConfigured={numbers.configured ?? true}
        searchQuery={search}
        onSearchChange={setSearch}
        hasMore={hasNextPage}
        isLoadingMore={isFetchingNextPage}
        // A page that failed is not asked for again and again while its place is in view.
        onLoadMore={isFetchNextPageError ? undefined : loadMore}
      />
      {isFetchNextPageError && <ErrorState className="m-4" onRetry={loadMore} />}
    </div>
  );
}
