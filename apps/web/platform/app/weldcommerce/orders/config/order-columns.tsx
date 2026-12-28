/** Column definitions for the WeldCommerce orders list. */

import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import type { ColumnDef } from '@/components/panel-entity-list';
import { formatPanelDate } from '@/components/objects/_shared/simple-object-panel';
import type { OrderSummary } from '@/hooks/queries/use-commerce-orders-queries';
import { getLocale, getTranslations } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import {
  approvalStatusLabel,
  approvalStatusTone,
  fulfillmentStatusLabel,
  fulfillmentStatusTone,
  money,
  orderStatusLabel,
  orderStatusTone,
  paymentStatusLabel,
  paymentStatusTone,
  sourceLabel,
} from '../../lib/orders';

/** A status in one line: a label too long for its column ends in "…" and is whole in its tooltip. */
function StatusLabel({ tone, label }: Readonly<{ tone: SoftTone; label: string }>) {
  return (
    <SoftBadge tone={tone} title={label} className="max-w-full">
      <span className="truncate">{label}</span>
    </SoftBadge>
  );
}

export function OrderStatusBadge({ status }: Readonly<{ status: OrderSummary['status'] }>) {
  return <StatusLabel tone={orderStatusTone(status)} label={orderStatusLabel(status)} />;
}

export function PaymentStatusBadge({ status }: Readonly<{ status: OrderSummary['paymentStatus'] }>) {
  return <StatusLabel tone={paymentStatusTone(status)} label={paymentStatusLabel(status)} />;
}

export function FulfillmentStatusBadge({ status }: Readonly<{ status: OrderSummary['fulfillmentStatus'] }>) {
  return <StatusLabel tone={fulfillmentStatusTone(status)} label={fulfillmentStatusLabel(status)} />;
}

/** Pending and rejected approvals show next to the status; "no approval needed" and "approved" are not worth a badge. */
export function ApprovalFlag({ status }: Readonly<{ status: OrderSummary['approvalStatus'] }>) {
  if (status !== 'pending' && status !== 'rejected') return null;
  return <StatusLabel tone={approvalStatusTone(status)} label={approvalStatusLabel(status)} />;
}

/** The order's status, with its approval badge under it while that matters. */
function StatusCell({ order }: Readonly<{ order: OrderSummary }>) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <OrderStatusBadge status={order.status} />
      <ApprovalFlag status={order.approvalStatus} />
    </span>
  );
}

/** The buyer: the company when the order has one, with the person under it. */
function CustomerCell({ order }: Readonly<{ order: OrderSummary }>) {
  const primary = order.companyName?.trim() || order.customerName?.trim() || order.customerEmail?.trim() || '—';
  const secondary = order.companyName?.trim() ? order.customerName?.trim() || order.customerEmail?.trim() : order.customerEmail?.trim();
  return (
    <span className="block min-w-0">
      <span className="block truncate">{primary}</span>
      {secondary && secondary !== primary && <span className="block truncate text-xs text-muted-foreground">{secondary}</span>}
    </span>
  );
}

/**
 * The columns keep their width (`shrink-0`), so a badge never runs into the
 * next column; each appears once the list (`@…/list`, see `PanelEntityList`)
 * is wide enough for it, the ones that matter most first.
 *
 * `channelNames` maps a channel id to its name; an order of a channel not in it (or none) shows a dash.
 */
export function buildOrderColumns(channelNames: ReadonlyMap<string, string> = new Map()): ColumnDef<OrderSummary>[] {
  const t = getTranslations('commerce').orders;
  return [
    {
      id: 'order',
      header: t.columns.order,
      width: 'flex-1 min-w-[84px] @2xl/list:min-w-[110px]',
      render: (o) => <span className="block truncate font-medium tabular-nums">{o.orderNumber}</span>,
    },
    {
      id: 'customer',
      header: t.columns.customer,
      width: 'hidden @2xl/list:block shrink-0 w-[160px] @[1100px]/list:w-[200px]',
      render: (o) => <CustomerCell order={o} />,
    },
    {
      id: 'status',
      header: t.columns.status,
      width: 'shrink-0 w-[112px] @lg/list:w-[140px]',
      render: (o) => <StatusCell order={o} />,
    },
    {
      id: 'payment',
      header: t.columns.payment,
      width: 'hidden @[830px]/list:block shrink-0 w-[140px]',
      render: (o) => <PaymentStatusBadge status={o.paymentStatus} />,
    },
    {
      id: 'fulfilment',
      header: t.columns.fulfilment,
      width: 'hidden @[1140px]/list:block shrink-0 w-[140px]',
      render: (o) => <FulfillmentStatusBadge status={o.fulfillmentStatus} />,
    },
    {
      id: 'source',
      header: t.columns.source,
      width: 'hidden @[1540px]/list:block shrink-0 w-[110px]',
      render: (o) => <span className="block truncate text-muted-foreground">{sourceLabel(o.source)}</span>,
    },
    {
      id: 'channel',
      header: t.columns.channel,
      width: 'hidden @[1400px]/list:block shrink-0 w-[130px]',
      render: (o) => (
        <span className="block truncate text-muted-foreground">{(o.channelId && channelNames.get(o.channelId)) || '—'}</span>
      ),
    },
    {
      id: 'items',
      header: t.columns.items,
      width: 'hidden @[1250px]/list:block shrink-0 w-[90px]',
      render: (o) => (
        <span className="block truncate text-muted-foreground tabular-nums">
          {plural(o.itemCount, t.itemsCount, getLocale())}
        </span>
      ),
    },
    {
      id: 'total',
      header: t.columns.total,
      width: 'shrink-0 w-[92px] @lg/list:w-[110px]',
      render: (o) => <span className="block truncate tabular-nums">{money(o.total, o.currency)}</span>,
    },
    {
      id: 'date',
      header: t.columns.date,
      width: 'hidden @[950px]/list:block shrink-0 w-[100px]',
      render: (o) => <span className="text-muted-foreground tabular-nums">{formatPanelDate(o.placedAt) ?? '—'}</span>,
    },
  ];
}
