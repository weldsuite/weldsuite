import { Suspense, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from '@/lib/router';
import { useDebounce } from '@/hooks/use-debounce';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import {
  useInfiniteCommerceDiscounts,
  type CommerceDiscount,
  type DiscountListParams,
} from '@/hooks/queries/use-commerce-orders-queries';
import { getTranslations } from '@/lib/i18n';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { useI18n } from '@/lib/i18n/provider';
import { DiscountsList } from './components/discounts-list';
import { OfferIdeas } from './components/offer-ideas';

/** The tabs of Offers. Codes is the list of discounts; Running and Past are that list, filtered. */
const TABS = ['ideas', 'running', 'codes', 'past'] as const;
type Tab = (typeof TABS)[number];
const FIXED_STATUS: Partial<Record<Tab, string>> = { running: 'active', past: 'expired' };

function tabOf(params: { get: (key: string) => string | null }): Tab {
  const tab = TABS.find((value) => value === params.get('tab'));
  if (tab) return tab;
  // An older link with a search, a status filter or an opened discount means the list.
  return ['search', 'effectiveStatus', 'open', 'stack'].some((key) => params.get(key)) ? 'codes' : 'ideas';
}

function DiscountList({ tab }: Readonly<{ tab: Tab }>) {
  const t = getTranslations('commerce').discounts;
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams.get('search') || '';
  const debouncedSearch = useDebounce(search, 300);
  const fixed = FIXED_STATUS[tab];
  const effectiveStatus = fixed ?? (searchParams.get('effectiveStatus') || undefined);

  // Search and the status filter live in the URL, so they survive a reload and can be shared.
  const setParam = useCallback(
    (key: string, value: string | undefined) => {
      const params = new URLSearchParams(searchParams.toString());
      // Another status than the tab's own is a look at all codes.
      if (key === 'effectiveStatus' && fixed) params.set('tab', 'codes');
      if (value) params.set(key, value);
      else params.delete(key);
      const qs = params.toString();
      const query = qs ? `?${qs}` : '';
      router.replace(`/weldcommerce/discounts${query}`);
    },
    [router, searchParams, fixed],
  );

  const params = useMemo<DiscountListParams>(() => {
    const p: DiscountListParams = { limit: 50 };
    if (debouncedSearch) p.search = debouncedSearch;
    if (effectiveStatus) p.effectiveStatus = effectiveStatus;
    return p;
  }, [debouncedSearch, effectiveStatus]);

  const { data, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteCommerceDiscounts(params);
  const rows = useMemo<CommerceDiscount[]>(() => data?.pages.flatMap((p) => p.data ?? []) ?? [], [data]);

  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (isError && rows.length === 0) {
    return (
      <div className="p-6">
        <ErrorState message={t.loadFailed} onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <DiscountsList
      discounts={rows}
      isLoading={isLoading}
      search={search}
      onSearchChange={(value) => setParam('search', value || undefined)}
      effectiveStatus={effectiveStatus}
      onEffectiveStatusChange={(value) => setParam('effectiveStatus', value)}
      onLoadMore={handleLoadMore}
      hasMore={!!hasNextPage}
      isFetchingMore={isFetchingNextPage}
    />
  );
}

function DiscountsPageContent() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.offers;
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = tabOf(searchParams);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-[49px] shrink-0 items-center border-b px-4 py-2">
        <SegmentedControl
          ariaLabel={copy.viewsLabel}
          value={tab}
          onChange={(next) => router.replace(`/weldcommerce/discounts?tab=${next}`)}
          options={TABS.map((value) => ({ value, label: copy.tabs[value] }))}
        />
      </div>
      <div className="min-h-0 flex-1">{tab === 'ideas' ? <OfferIdeas /> : <DiscountList tab={tab} />}</div>
    </div>
  );
}

export default function CommerceDiscountsPage() {
  return (
    <Suspense fallback={<CommerceListSkeleton />}>
      <DiscountsPageContent />
    </Suspense>
  );
}
