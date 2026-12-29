import { useState, useMemo } from 'react';
import { Boxes, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyStateIllustration } from '@/components/entity-list';
import { PanelEntityList } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import type { WeldstashStockRow } from '@weldsuite/core-api-client/schemas/weldstash';
import { getTranslations } from '@/lib/i18n';
import { useAllWeldstashWarehouses } from '@/hooks/queries/use-weldstash-queries';
import { buildStockColumns } from '../config/stock-columns';
import { AdjustStockDialog } from './adjust-stock-dialog';

interface StockListProps {
  stock: WeldstashStockRow[];
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  /** Set while only low-stock items are listed: the toolbar says so and offers to stop. */
  onClearLowStock?: () => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
}

export function StockList({
  stock,
  isLoading,
  error,
  onRetry,
  search,
  onSearchChange,
  onClearLowStock,
  onLoadMore,
  hasMore,
  isFetchingMore,
}: Readonly<StockListProps>) {
  const t = getTranslations('common');
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldstash/stock');

  const [adjustOpen, setAdjustOpen] = useState(false);

  // Stock in a warehouse managed in Odoo is read-only here; its rows say so.
  const warehouses = useAllWeldstashWarehouses();
  const warehouseRows = warehouses.data?.data;
  const columns = useMemo(
    () => buildStockColumns(new Set((warehouseRows ?? []).filter((w) => w.managedByConnectionId).map((w) => w.id))),
    [warehouseRows],
  );

  return (
    <>
      <PanelEntityList<WeldstashStockRow>
        items={stock}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        columns={columns}
        // A stock row's subject is its product, so that's what opens.
        onRowClick={(row) => openObjectPanel({ type: 'product', id: row.productId })}
        objectPanel={{ type: 'product', getId: (row) => row.productId }}
        // No onEdit / onDelete: stock is a ledger projection. It moves through
        // /inventory/adjust, which also writes the movement row — an edit here
        // would change the level without its history.
        searchQuery={search}
        onSearchChange={onSearchChange}
        searchPlaceholder={t.weldstash.stock.searchPlaceholder}
        leftActionButtons={
          onClearLowStock ? (
            <Button type="button" variant="secondary" size="sm" className="h-8" aria-label={`${t.weldstash.stock.lowStockFilter}: ${t.weldstash.stock.clearLowStockFilter}`} onClick={onClearLowStock}>
              {t.weldstash.stock.lowStockFilter}
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          ) : undefined
        }
        createButton={{ label: t.weldstash.stock.adjustTitle, onClick: () => setAdjustOpen(true) }}
        hasMore={hasMore}
        isLoadingMore={isFetchingMore}
        onLoadMore={onLoadMore}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <Boxes className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: onClearLowStock ? t.weldstash.stock.lowStockEmpty : t.weldstash.stock.empty,
          description: t.weldstash.stock.readOnlyHint,
          action: onClearLowStock
            ? { label: t.weldstash.stock.clearLowStockFilter, onClick: onClearLowStock }
            : { label: t.weldstash.stock.adjustTitle, onClick: () => setAdjustOpen(true) },
        }}
      />

      {/* Mounted per opening, so a cancelled entry is never still in it. */}
      {adjustOpen && <AdjustStockDialog open onOpenChange={setAdjustOpen} />}
    </>
  );
}
