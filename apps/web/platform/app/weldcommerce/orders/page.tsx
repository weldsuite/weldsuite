import { Suspense } from 'react';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { useRouter, useSearchParams } from '@/lib/router';
import { OrdersNow } from './components/orders-now';
import OrdersTablePage from './components/orders-table-page';

/** Filters of the full table: a link that carries one opens the table, not the simple list. */
const TABLE_PARAMS = ['status', 'paymentStatus', 'fulfillmentStatus', 'approvalStatus', 'source', 'channelId', 'from', 'to'] as const;

function OrdersPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = searchParams.get('view');
  if (view === 'table' || TABLE_PARAMS.some((key) => searchParams.get(key))) return <OrdersTablePage />;

  const set = (key: string, value: string | undefined) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    const query = params.toString();
    const suffix = query ? `?${query}` : '';
    router.replace(`/weldcommerce/orders${suffix}`);
  };

  return (
    <OrdersNow
      view={view}
      search={searchParams.get('search') ?? ''}
      onView={(next) => set('view', next === 'open' ? undefined : next)}
      onSearch={(next) => set('search', next || undefined)}
    />
  );
}

export default function CommerceOrdersPage() {
  return (
    <Suspense fallback={<CommerceListSkeleton />}>
      <OrdersPageContent />
    </Suspense>
  );
}
