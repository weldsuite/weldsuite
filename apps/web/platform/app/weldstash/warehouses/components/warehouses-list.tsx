import { useState, useMemo } from 'react';
import { toast } from 'sonner';
import { useConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Warehouse } from 'lucide-react';
import { EmptyStateIllustration } from '@/components/entity-list';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { PanelEntityList } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { useDeleteWeldstashWarehouse } from '@/hooks/queries/use-weldstash-queries';
import type { WeldstashWarehouse } from '@weldsuite/core-api-client/schemas/weldstash';
import { getTranslations } from '@/lib/i18n';
import { buildWarehouseColumns } from '../config/warehouse-columns';
import { WarehouseDialog } from './warehouse-dialog';

interface WarehousesListProps {
  warehouses: WeldstashWarehouse[];
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
}

export function WarehousesList({
  warehouses,
  isLoading,
  error,
  onRetry,
  search,
  onSearchChange,
  onLoadMore,
  hasMore,
  isFetchingMore,
}: Readonly<WarehousesListProps>) {
  const t = getTranslations('weldstash');
  const ts = getTranslations('common');
  const deleteMut = useDeleteWeldstashWarehouse();
  const { confirm, confirmDialog } = useConfirmDialog();
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldstash/warehouses');

  const [createOpen, setCreateOpen] = useState(false);
  useCreateIntent(() => setCreateOpen(true));
  const [editing, setEditing] = useState<WeldstashWarehouse | undefined>();

  const columns = useMemo(() => buildWarehouseColumns(), []);

  const handleDelete = async (warehouse: WeldstashWarehouse) => {
    const confirmed = await confirm({
      title: ts.weldstash.warehouses.confirmDelete,
      confirmLabel: ts.actions.delete,
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await deleteMut.mutateAsync(warehouse.id);
      toast.success(ts.weldstash.warehouses.toastDeleted);
    } catch (err) {
      toast.error((err as Error).message || t.common.deleteFailed);
    }
  };

  return (
    <>
      <PanelEntityList<WeldstashWarehouse>
        items={warehouses}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        columns={columns}
        onRowClick={(w) => openObjectPanel({ type: 'warehouse', id: w.id })}
        objectPanel={{ type: 'warehouse' }}
        onEdit={setEditing}
        onDelete={handleDelete}
        searchQuery={search}
        onSearchChange={onSearchChange}
        searchPlaceholder={ts.weldstash.warehouses.searchPlaceholder}
        createButton={{
          label: ts.weldstash.warehouses.newWarehouse,
          onClick: () => setCreateOpen(true),
        }}
        hasMore={hasMore}
        isLoadingMore={isFetchingMore}
        onLoadMore={onLoadMore}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <Warehouse className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: ts.weldstash.warehouses.empty,
          description: ts.weldstash.warehouses.searchPlaceholder,
          action: {
            label: ts.weldstash.warehouses.newWarehouse,
            onClick: () => setCreateOpen(true),
          },
        }}
      />

      {createOpen && <WarehouseDialog open={createOpen} onOpenChange={setCreateOpen} />}
      {editing && (
        <WarehouseDialog
          open={!!editing}
          onOpenChange={(o) => !o && setEditing(undefined)}
          warehouse={editing}
        />
      )}
      {confirmDialog}
    </>
  );
}
