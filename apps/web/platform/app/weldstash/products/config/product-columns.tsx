/**
 * Column definitions for the WeldStash products list: the warehouse view shows
 * stock, low-stock threshold and tracking rather than price and brand.
 */

import { Badge } from '@weldsuite/ui/components/badge';
import type { WeldstashProduct } from '@weldsuite/core-api-client/schemas/weldstash';
import type { ColumnDef } from '@/components/panel-entity-list';
import { NarrowDetails, labelled } from '@/app/weldstash/components/narrow-details';
import { getTranslations } from '@/lib/i18n';

export function productStatusVariant(status: string | null | undefined) {
  if (status === 'active') return 'default';
  if (status === 'draft') return 'outline';
  return 'secondary';
}

export function buildWeldstashProductColumns(): ColumnDef<WeldstashProduct>[] {
  const t = getTranslations('weldstash');
  return [
    {
      id: 'name',
      header: t.fields.name,
      width: 'flex-1 min-w-[100px] @[768px]/list:min-w-[180px]',
      render: (p) => (
        <>
          <span className="font-medium truncate block">{p.name}</span>
          <NarrowDetails items={[p.sku, labelled(t.fields.stock, p.inventoryQuantity ?? 0)]} />
        </>
      ),
    },
    {
      id: 'sku',
      header: t.fields.sku,
      width: 'w-[150px] shrink-0 hidden @[768px]/list:block',
      render: (p) => <span className="text-muted-foreground">{p.sku ?? '—'}</span>,
    },
    {
      id: 'stock',
      header: t.fields.stock,
      width: 'w-[100px] shrink-0 hidden @[768px]/list:block',
      render: (p) => {
        const qty = p.inventoryQuantity ?? 0;
        const low = p.lowStockThreshold;
        const isLow = low != null && qty <= low;
        return (
          <span className={isLow ? 'text-amber-600 dark:text-amber-400 font-medium' : undefined}>
            {qty}
          </span>
        );
      },
    },
    {
      id: 'lowStockThreshold',
      header: t.fields.lowStockAt,
      width: 'w-[120px] shrink-0 hidden @[830px]/list:block',
      render: (p) => <span className="text-muted-foreground">{p.lowStockThreshold ?? '—'}</span>,
    },
    {
      id: 'trackInventory',
      header: t.fields.tracked,
      width: 'w-[110px] shrink-0 hidden @[950px]/list:block',
      render: (p) => (
        <span className="text-muted-foreground">
          {p.trackInventory === false ? t.common.no : t.common.yes}
        </span>
      ),
    },
    {
      id: 'status',
      header: t.fields.status,
      width: 'w-[90px] shrink-0 @[768px]/list:w-[120px]',
      render: (p) => (
        <Badge variant={productStatusVariant(p.status)} className="capitalize">
          {p.status}
        </Badge>
      ),
    },
  ];
}
