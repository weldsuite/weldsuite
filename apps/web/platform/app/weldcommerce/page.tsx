import { Package, ClipboardList, Truck, Wallet } from 'lucide-react';
import { KpiGrid, KpiCard } from '@weldsuite/ui/components/kpi-card';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { formatPanelDate, formatPanelMoney } from '@/components/objects/_shared/simple-object-panel';
import { useCommerceOverview, type CommerceRecentOrder } from '@/hooks/queries/use-commerce-queries';
import { Link } from '@/lib/router';
import { getLocale, getTranslations } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { fill } from './lib/text';
import { FulfillmentStatusBadge, OrderStatusBadge, PaymentStatusBadge } from './orders/config/order-columns';
import { CommerceOverviewSkeleton } from './skeletons';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

const NO_STATUS = <span className="text-muted-foreground">—</span>;

/**
 * The WeldCommerce overview (phase 0 of the rebuild): catalogue and order
 * counts, revenue of the last 30 days per currency, and the newest orders.
 * Each section shows only when the member may read it.
 */
export default function WeldCommerceOverview() {
  const t = getTranslations('commerce').overview;
  const { data, isLoading, error, refetch } = useCommerceOverview();
  const overview = data?.data;
  useWorkspaceFormat(); // re-render when the amount and date format changes

  if (error) {
    return (
      <div className="container mx-auto max-w-[1600px] p-6">
        <ErrorState message={t.loadFailed} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (isLoading) return <CommerceOverviewSkeleton />;

  const columns: ListTableColumn<CommerceRecentOrder>[] = [
    {
      id: 'order',
      header: t.columns.order,
      width: 'flex-1 min-w-0',
      // Opens the order's panel on the orders list. On a phone the status goes under the number.
      cell: (row) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          <Link
            href={`/weldcommerce/orders?stack=order:${encodeURIComponent(row.id)}`}
            className="block max-w-full truncate font-medium text-primary hover:underline dark:text-blue-400"
          >
            {row.orderNumber ?? row.id}
          </Link>
          {row.status && (
            <span className="max-w-full @sm/list:hidden">
              <OrderStatusBadge status={row.status} />
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'customer',
      header: t.columns.customer,
      width: 'hidden @xl/list:block flex-1 min-w-0',
      cell: (row) => <span className="block truncate">{row.customerName ?? '—'}</span>,
    },
    {
      id: 'status',
      header: t.columns.status,
      width: 'hidden @sm/list:block shrink-0 w-[112px] @lg/list:w-[140px]',
      cell: (row) => (row.status ? <OrderStatusBadge status={row.status} /> : NO_STATUS),
    },
    {
      id: 'payment',
      header: t.columns.payment,
      width: 'hidden @3xl/list:block shrink-0 w-[140px]',
      cell: (row) => (row.paymentStatus ? <PaymentStatusBadge status={row.paymentStatus} /> : NO_STATUS),
    },
    {
      id: 'fulfilment',
      header: t.columns.fulfilment,
      width: 'hidden @4xl/list:block shrink-0 w-[140px]',
      cell: (row) => (row.fulfillmentStatus ? <FulfillmentStatusBadge status={row.fulfillmentStatus} /> : NO_STATUS),
    },
    {
      id: 'total',
      header: t.columns.total,
      width: 'shrink-0 w-[92px] @lg/list:w-[110px]',
      align: 'right',
      accessor: (row) => formatPanelMoney(row.total, row.currency ?? 'EUR') ?? '—',
    },
    {
      id: 'date',
      header: t.columns.date,
      width: 'hidden @2xl/list:block shrink-0 w-[100px]',
      accessor: (row) => formatPanelDate(row.createdAt) ?? '—',
    },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="container mx-auto max-w-[1600px] space-y-6 p-6">
        <KpiGrid>
          {(isLoading || overview?.products) && (
            <KpiCard
              label={t.products}
              value={overview?.products?.total ?? '—'}
              hint={
                overview?.products
                  ? fill(t.productsHint, { active: overview.products.active, draft: overview.products.draft })
                  : undefined
              }
              icon={Package}
              loading={isLoading}
            />
          )}
          {(isLoading || overview?.orders) && (
            <>
              <KpiCard label={t.openOrders} value={overview?.orders?.open ?? '—'} icon={ClipboardList} loading={isLoading} />
              <KpiCard
                label={t.awaitingFulfilment}
                value={overview?.orders?.awaitingFulfilment ?? '—'}
                icon={Truck}
                loading={isLoading}
              />
              <KpiCard
                label={t.unpaid}
                value={overview?.orders?.unpaid ?? '—'}
                icon={Wallet}
                tone={(overview?.orders?.unpaid ?? 0) > 0 ? 'warning' : 'default'}
                loading={isLoading}
              />
            </>
          )}
        </KpiGrid>

        {overview?.revenueLast30Days && (
          <SectionCard title={t.revenueTitle} description={t.revenueDescription}>
            {overview.revenueLast30Days.length === 0 ? (
              <EmptyText>{t.revenueEmpty}</EmptyText>
            ) : (
              <ul className="divide-y">
                {overview.revenueLast30Days.map((row) => (
                  <li key={row.currency} className="flex items-center justify-between py-2">
                    <span className="font-medium tabular-nums">{formatPanelMoney(row.revenue, row.currency)}</span>
                    <span className="text-sm text-muted-foreground">{plural(row.orders, t.revenueOrders, getLocale())}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}

        {overview?.recentOrders && (
          <SectionCard title={t.recentTitle}>
            {/* The columns follow the table's own width (`@…/list`). */}
            <div className="@container/list">
              <ListTable
                columns={columns}
                data={overview.recentOrders}
                rowKey={(row) => row.id}
                emptyMessage={t.recentEmpty}
                dense
              />
            </div>
          </SectionCard>
        )}
      </div>
    </div>
  );
}
