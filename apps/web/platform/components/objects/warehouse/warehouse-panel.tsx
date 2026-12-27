/**
 * Warehouse object panel — detail view over app-api `/warehouses/:id`, plus
 * the stock currently held there.
 *
 * Tabs are warehouse-specific rather than the CRM default set; see
 * `_shared/focused-tabs.ts`.
 */

import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Boxes } from 'lucide-react';
import { OdooManagedBadge } from '@/app/weldstash/components/odoo-managed-badge';
import { getTranslations } from '@/lib/i18n';
import { useInfiniteWeldstashStock, useWeldstashWarehouse } from '@/hooks/queries/use-weldstash-queries';
import {
  SimpleObjectPanel,
  formatPanelDate,
  SectionHeader,
  ProseBlock,
  LineItemList,
  type ObjectPanelComponentProps,
} from '@/components/objects/_shared/simple-object-panel';
import { detailsTab, extraTab } from '@/components/objects/_shared/focused-tabs';

export function WarehousePanel(props: Readonly<ObjectPanelComponentProps>) {
  const t = getTranslations('weldstash');
  const tc = getTranslations('weldstashPurchasing').common;
  const { id } = props;
  const { data, isLoading, error } = useWeldstashWarehouse(id);
  const warehouse = data?.data;

  const stock = useInfiniteWeldstashStock({ limit: 50, warehouseId: id });
  const stockRows = stock.data?.pages.flatMap((page) => page.data ?? []) ?? [];

  return (
    <SimpleObjectPanel
      {...props}
      objectType="warehouse"
      isLoading={isLoading}
      hasError={!!error}
      hasData={!!warehouse}
      title={warehouse?.name}
      subtitle={warehouse?.code ?? undefined}
      openHref={warehouse ? `/weldstash/warehouses?open=${warehouse.id}` : undefined}
      tabs={[detailsTab(t.panel.tabDetails), extraTab('stock', t.panel.tabStock, Boxes)]}
      renderTab={(tabId) => {
        if (tabId !== 'stock') return null;
        if (stockRows.length === 0) return <ProseBlock>{t.panel.noStock}</ProseBlock>;
        return (
          <div className="space-y-2">
            <SectionHeader>{t.panel.tabStock}</SectionHeader>
            <LineItemList
              items={stockRows}
              getKey={(r) => r.id}
              renderLeft={(r) => (
                <span className="truncate">{r.productName ?? r.productId}</span>
              )}
              renderRight={(r) => `${r.quantityAvailable} / ${r.quantityOnHand}`}
            />
            {stock.hasNextPage && (
              <div className="flex justify-center px-4">
                <Button variant="outline" size="sm" disabled={stock.isFetchingNextPage} onClick={() => void stock.fetchNextPage()}>
                  {stock.isFetchingNextPage ? tc.loading : tc.loadMore}
                </Button>
              </div>
            )}
            <p className="px-4 pb-2 text-xs text-muted-foreground">{t.panel.stockLegend}</p>
          </div>
        );
      }}
      statusBadges={
        warehouse && (
          <>
            <Badge variant={warehouse.isActive === false ? 'secondary' : 'default'}>
              {warehouse.isActive === false ? t.status.inactive : t.status.active}
            </Badge>
            {warehouse.isDefault && <Badge variant="outline">{t.fields.isDefault}</Badge>}
            {warehouse.managedByConnectionId && <OdooManagedBadge />}
          </>
        )
      }
      fields={
        warehouse
          ? [
              { label: t.fields.address, value: warehouse.addressLine1 },
              { label: t.fields.city, value: warehouse.city },
              { label: t.fields.country, value: warehouse.country },
              { label: t.fields.contact, value: warehouse.contactName },
              { label: t.fields.email, value: warehouse.contactEmail },
              { label: t.fields.phone, value: warehouse.contactPhone },
              { label: t.fields.timezone, value: warehouse.timezone },
              { label: t.fields.created, value: formatPanelDate(warehouse.createdAt), tabular: true },
            ]
          : []
      }
    />
  );
}
