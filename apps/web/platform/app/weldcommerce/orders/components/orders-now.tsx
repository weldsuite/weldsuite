/**
 * WeldCommerce → Orders: every order with what happens to it now, and the
 * questions about the ones that wait, answered one at a time over the list.
 * The full table with its filters stays at `?view=table`.
 */
import { useMemo } from 'react';
import { CheckCircle2, ClipboardList, Clock, CreditCard, Mail, Package, Plus, Truck, XCircle, type LucideIcon } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import type { ListOrdersNowQuery, OrderNow, OrderNowRow } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AppIcon } from '@/components/app-icon';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useDebounce } from '@/hooks/use-debounce';
import { isCommerceAiAvailable, useOrderNowCounts, useOrderQuestions, useOrdersNow } from '@/hooks/queries/use-commerce-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { amount } from '../../lib/assistant-format';
import { nowText, waitingText, type AssistantCopy } from '../../lib/assistant-text';
import { OrderIsland, useQuestionQueue } from './order-island';

type View = NonNullable<ListOrdersNowQuery['view']>;
const VIEWS: readonly View[] = ['open', 'waiting', 'done', 'all'];

const ICONS: Partial<Record<OrderNow['code'], LucideIcon>> = {
  waits_payment: CreditCard,
  payment_failed: CreditCard,
  waits_stock: Clock,
  ready_to_pick: ClipboardList,
  picking: ClipboardList,
  packing: Package,
  shipped: Truck,
  delivered: CheckCircle2,
  done: CheckCircle2,
  cancelled: XCircle,
  refunded: XCircle,
};

function NowCell({ row }: Readonly<{ row: OrderNowRow }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.orders;
  if (row.waits) {
    return (
      <span className="flex min-w-0 items-center gap-2 font-medium text-agent-ink">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        <span className="min-w-0 break-words">{waitingText(row.now, copy)}</span>
      </span>
    );
  }
  const Icon = ICONS[row.now.code] ?? Clock;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 break-words">
        {nowText(row.now, copy)}
        {row.now.code === 'shipped' && row.now.trackingUrl ? (
          <a
            href={row.now.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={copy.track.replace('{number}', row.orderNumber)}
            className="ml-2 inline-flex align-middle text-muted-foreground hover:text-foreground"
          >
            <Truck className="size-4" aria-hidden="true" />
          </a>
        ) : null}
      </span>
    </span>
  );
}

function viewOf(value: string | null): View {
  return VIEWS.find((view) => view === value) ?? 'open';
}

function emptyText(view: View, copy: AssistantCopy['orders']): string {
  if (view === 'waiting') return copy.emptyWaiting;
  return view === 'done' ? copy.emptyDone : copy.empty;
}

export function OrdersNow({ view: requested, search, onView, onSearch }: Readonly<{ view: string | null; search: string; onView: (view: string) => void; onSearch: (search: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.orders;
  const router = useRouter();
  const view = viewOf(requested);
  const canCreate = useCan('orders:create');
  const debounced = useDebounce(search, 300);
  const params = useMemo<ListOrdersNowQuery>(() => ({ view, limit: 50, ...(debounced ? { search: debounced } : {}) }), [view, debounced]);
  const query = useOrdersNow(params);
  const counts = useOrderNowCounts();
  const questions = useOrderQuestions();
  const queue = useQuestionQueue(questions.data ?? []);
  const { open: openPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldcommerce/orders');
  useCreateIntent(() => {
    if (canCreate) router.push('/weldcommerce/orders/new');
  });

  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);

  const columns: ListTableColumn<OrderNowRow>[] = [
    { id: 'order', header: copy.columns.order, width: 'w-[92px] shrink-0', cell: (row) => <span className="truncate">{row.orderNumber}</span> },
    {
      id: 'customer',
      header: copy.columns.customer,
      width: 'flex-1 min-w-0',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.customerName ?? '—'}</span>
          <span className="truncate text-xs text-muted-foreground">{[row.business ? copy.business : null, row.city].filter(Boolean).join(', ')}</span>
          <span className="text-xs @3xl/orders:hidden">
            <NowCell row={row} />
          </span>
        </span>
      ),
    },
    {
      id: 'from',
      header: copy.columns.from,
      width: 'hidden @4xl/orders:block w-[130px] shrink-0',
      cell: (row) => <span className="block truncate">{row.channelName ?? row.source ?? '—'}</span>,
    },
    {
      id: 'total',
      header: copy.columns.total,
      width: 'w-[96px] shrink-0',
      align: 'right',
      cell: (row) => <span className="tabular-nums">{amount(row.total, row.currency)}</span>,
    },
    { id: 'now', header: copy.columns.now, width: 'hidden @3xl/orders:flex w-[38%] min-w-0', cell: (row) => <NowCell row={row} /> },
  ];

  const count = (key: View) => (key === 'open' || key === 'waiting' ? counts.data?.[key] : undefined);
  const emptyMessage = debounced ? copy.noResults : emptyText(view, copy);

  let body;
  if (query.isError && rows.length === 0) {
    body = (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  } else if (query.isPending) {
    body = <CommerceListSkeleton />;
  } else {
    body = (
      <>
        <ListTable
          columns={columns}
          data={rows}
          rowKey={(row) => row.id}
          rowLabel={(row) => `${row.orderNumber} ${row.customerName ?? ''}`.trim()}
          rowClassName={(row) => (queue.current?.orderId === row.id ? 'bg-agent-soft hover:bg-agent-soft' : undefined)}
          onRowClick={(row) => openPanel({ type: 'order', id: row.id })}
          emptyMessage={emptyMessage}
          headerWhenEmpty
        />
        {query.hasNextPage ? (
          <div className="flex justify-center p-3">
            <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {copy.loadMore}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[57px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <SegmentedControl
          ariaLabel={copy.viewsLabel}
          value={view}
          onChange={onView}
          options={VIEWS.map((value) => {
            const n = count(value);
            return { value, label: n === undefined ? copy.tabs[value] : `${copy.tabs[value]} ${n}` };
          })}
        />
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={(event) => onSearch(event.target.value)} placeholder={copy.search} aria-label={copy.search} className="w-44" />
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/weldcommerce/orders?view=table">{copy.table}</Link>
          </Button>
          {canCreate && isCommerceAiAvailable() ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/weldcommerce/orders/from-text">
                <Mail aria-hidden="true" />
                {copy.paste}
              </Link>
            </Button>
          ) : null}
          {canCreate ? (
            <Button asChild size="sm">
              <Link href="/weldcommerce/orders/new">
                <Plus aria-hidden="true" />
                {copy.newOrder}
              </Link>
            </Button>
          ) : null}
        </div>
      </header>
      {/* Room under the last order, so the agent never covers it. */}
      <div className="@container/orders min-h-0 flex-1 overflow-y-auto pb-80">{body}</div>
      <OrderIsland queue={queue} />
    </div>
  );
}
