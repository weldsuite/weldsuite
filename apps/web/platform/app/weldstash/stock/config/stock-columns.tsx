/**
 * Column definitions for the WeldStash stock list.
 *
 * Read-only by design: stock levels are a projection of the inventory ledger
 * and move via `/inventory/adjust`, which also writes a movement row. The list
 * therefore offers no edit/delete row actions — the Adjust dialog is the only
 * write path.
 */

import type { WeldstashStockRow } from '@weldsuite/core-api-client/schemas/weldstash';
import type { ColumnDef } from '@/components/panel-entity-list';
import { NarrowDetails, labelled } from '@/app/weldstash/components/narrow-details';
import { getTranslations } from '@/lib/i18n';
import { OdooManagedBadge } from '../../components/odoo-managed-badge';

export function buildStockColumns(managedWarehouseIds: ReadonlySet<string> = new Set()): ColumnDef<WeldstashStockRow>[] {
  const t = getTranslations('common');
  return [
    {
      id: 'product',
      header: t.weldstash.stock.colProduct,
      width: 'flex-1 min-w-[100px] @[768px]/list:min-w-[180px]',
      render: (s) => (
        <>
          <span className="font-medium truncate block">{s.productName ?? s.productId}</span>
          <NarrowDetails
            items={[
              labelled(t.weldstash.stock.colAvailable, s.quantityAvailable),
              labelled(t.weldstash.stock.colOnHand, s.quantityOnHand),
              s.warehouseName ?? s.warehouseId,
              s.productSku,
            ]}
          />
        </>
      ),
    },
    {
      id: 'sku',
      header: t.weldstash.stock.colSku,
      width: 'w-[140px] shrink-0 hidden @[1000px]/list:block',
      render: (s) => <span className="text-muted-foreground">{s.productSku ?? '—'}</span>,
    },
    {
      id: 'warehouse',
      header: t.weldstash.stock.colWarehouse,
      width: 'w-[180px] shrink-0 hidden @[768px]/list:block',
      render: (s) => (
        <span className="text-muted-foreground truncate block">
          {s.warehouseName ?? s.warehouseId}
          {managedWarehouseIds.has(s.warehouseId) && <OdooManagedBadge className="ml-2 align-middle" />}
        </span>
      ),
    },
    {
      id: 'onHand',
      header: t.weldstash.stock.colOnHand,
      width: 'w-[110px] shrink-0 hidden @[768px]/list:block',
      render: (s) => <span>{s.quantityOnHand}</span>,
    },
    {
      id: 'allocated',
      header: t.weldstash.stock.colAllocated,
      width: 'w-[110px] shrink-0 hidden @[850px]/list:block',
      render: (s) => <span className="text-muted-foreground">{s.quantityAllocated}</span>,
    },
    {
      id: 'available',
      header: t.weldstash.stock.colAvailable,
      width: 'w-[110px] shrink-0 hidden @[768px]/list:block',
      render: (s) => <span className="font-medium">{s.quantityAvailable}</span>,
    },
  ];
}
