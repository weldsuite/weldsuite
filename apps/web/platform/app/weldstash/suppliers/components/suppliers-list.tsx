import { useState, useMemo } from 'react';
import { toast } from 'sonner';
import { useConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Truck } from 'lucide-react';
import { EmptyStateIllustration } from '@/components/entity-list';
import { PanelEntityList } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import {
  useDeleteWeldstashSupplier,
  type WmsSupplier,
} from '@/hooks/queries/use-weldstash-queries';
import { getTranslations } from '@/lib/i18n';
import { buildSupplierColumns } from '../config/supplier-columns';
import { SupplierDialog } from './supplier-dialog';

interface SuppliersListProps {
  suppliers: WmsSupplier[];
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
}

export function SuppliersList({
  suppliers,
  isLoading,
  error,
  onRetry,
  search,
  onSearchChange,
  onLoadMore,
  hasMore,
  isFetchingMore,
}: Readonly<SuppliersListProps>) {
  const t = getTranslations('weldstash');
  const ts = getTranslations('common');
  const deleteMut = useDeleteWeldstashSupplier();
  const { confirm, confirmDialog } = useConfirmDialog();
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldstash/suppliers');

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<WmsSupplier | undefined>();

  const columns = useMemo(() => buildSupplierColumns(), []);

  const handleDelete = async (supplier: WmsSupplier) => {
    const confirmed = await confirm({
      title: ts.weldstash.suppliers.confirmDelete,
      confirmLabel: ts.actions.delete,
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await deleteMut.mutateAsync(supplier.id);
      toast.success(ts.weldstash.suppliers.toastDeleted);
    } catch (err) {
      toast.error((err as Error).message || t.common.deleteFailed);
    }
  };

  return (
    <>
      <PanelEntityList<WmsSupplier>
        items={suppliers}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        columns={columns}
        onRowClick={(s) => openObjectPanel({ type: 'supplier', id: s.id })}
        objectPanel={{ type: 'supplier' }}
        onEdit={setEditing}
        onDelete={handleDelete}
        searchQuery={search}
        onSearchChange={onSearchChange}
        searchPlaceholder={ts.weldstash.suppliers.searchPlaceholder}
        createButton={{
          label: ts.weldstash.suppliers.newSupplier,
          onClick: () => setCreateOpen(true),
        }}
        hasMore={hasMore}
        isLoadingMore={isFetchingMore}
        onLoadMore={onLoadMore}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <Truck className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: ts.weldstash.suppliers.empty,
          description: ts.weldstash.suppliers.searchPlaceholder,
          action: {
            label: ts.weldstash.suppliers.newSupplier,
            onClick: () => setCreateOpen(true),
          },
        }}
      />

      {createOpen && <SupplierDialog open={createOpen} onOpenChange={setCreateOpen} />}
      {editing && (
        <SupplierDialog
          open={!!editing}
          onOpenChange={(o) => !o && setEditing(undefined)}
          supplier={editing}
        />
      )}
      {confirmDialog}
    </>
  );
}
