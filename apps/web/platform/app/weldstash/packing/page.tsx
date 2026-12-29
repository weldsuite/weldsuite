import { Suspense, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PackageCheck, Tag } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { StashListSkeleton } from '@/app/weldstash/skeletons';
import { EmptyStateIllustration } from '@/components/entity-list';
import { PanelEntityList } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import {
  useInfiniteWeldstashPickLists,
  usePackWeldstashPickList,
  usePrintPackingSlip,
  useShipWeldstashPickList,
  type WeldstashPickList,
} from '@/hooks/queries/use-weldstash-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { CreateLabelsDialog } from '../shipping/components/create-labels-dialog';
import { buildPickListColumns } from '../pick-lists/config/pick-list-columns';

function PackingPageContent() {
  const t = getTranslations('common').weldstash;
  const tl = getTranslations('weldstash').shipping.labels;
  const { can } = usePermissions();
  // Carrier labels exist on the Rust editions only.
  const canCreateLabels = isFeatureAvailable('stash-shipping') && can('weldstash:parcels:create');
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldstash/packing');
  const completed = useInfiniteWeldstashPickLists({ limit: 50, status: 'completed' });
  const packed = useInfiniteWeldstashPickLists({ limit: 50, status: 'packed' });
  const pack = usePackWeldstashPickList();
  const printSlip = usePrintPackingSlip();
  const ship = useShipWeldstashPickList();
  const [shipId, setShipId] = useState<string | null>(null);
  const [labelsId, setLabelsId] = useState<string | null>(null);

  const rows = useMemo<WeldstashPickList[]>(() => {
    const a = completed.data?.pages.flatMap((p) => p.data ?? []) ?? [];
    const b = packed.data?.pages.flatMap((p) => p.data ?? []) ?? [];
    return [...a, ...b];
  }, [completed.data, packed.data]);

  const failed = [completed, packed].filter((query) => query.isError && !query.data);
  const columns = useMemo(() => buildPickListColumns(), []);

  const markShipped = async () => {
    if (!shipId) return;
    try {
      await ship.mutateAsync(shipId);
      toast.success(t.packing.toastShipped);
      setShipId(null);
    } catch (err) {
      toast.error((err as Error).message || t.packing.shipFailed);
    }
  };

  return (
    <>
    <PanelEntityList<WeldstashPickList>
      items={rows}
      isLoading={completed.isLoading || packed.isLoading}
      // Half a list would hide work that is ready to pack or ship, so either failing first load says so.
      error={failed.length > 0 ? failed[0]?.error : null}
      onRetry={() => {
        for (const query of failed) void query.refetch();
      }}
      columns={[
        ...columns,
        {
          id: 'actions',
          header: '',
          // A second line of the row until the list has room for the buttons beside the columns.
          width: canCreateLabels
            ? 'order-last basis-full @[1200px]/list:order-none @[1200px]/list:w-[420px] @[1200px]/list:shrink-0 @[1200px]/list:basis-auto'
            : 'order-last basis-full @[1060px]/list:order-none @[1060px]/list:w-[280px] @[1060px]/list:shrink-0 @[1060px]/list:basis-auto',
          headerClassName: canCreateLabels ? 'hidden @[1200px]/list:block' : 'hidden @[1060px]/list:block',
          render: (row) => (
            <div
              className={cn(
                'flex flex-wrap gap-2',
                canCreateLabels ? '@[1200px]/list:justify-end' : '@[1060px]/list:justify-end',
              )}
            >
              {row.status === 'completed' ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    pack.mutate(row.id, {
                      onSuccess: () => toast.success(t.packing.toastPacked.replace('{number}', row.pickListNumber)),
                      onError: (err) => toast.error((err as Error).message),
                    });
                  }}
                >
                  {t.packing.pack}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  printSlip.mutate(row.id, {
                    onError: (err) => toast.error((err as Error).message),
                  });
                }}
              >
                {t.packing.printSlip}
              </Button>
              {row.status === 'packed' && canCreateLabels ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLabelsId(row.id);
                  }}
                >
                  <Tag className="mr-1 size-3.5" aria-hidden="true" />
                  {tl.createAction}
                </Button>
              ) : null}
              {row.status === 'packed' ? (
                <Button
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShipId(row.id);
                  }}
                >
                  {t.packing.markShipped}
                </Button>
              ) : null}
            </div>
          ),
        },
      ]}
      onRowClick={(row) => openObjectPanel({ type: 'pick-list', id: row.id })}
      objectPanel={{ type: 'pick-list' }}
      rowClassName={canCreateLabels ? 'flex-wrap @[1200px]/list:flex-nowrap' : 'flex-wrap @[1060px]/list:flex-nowrap'}
      emptyState={{
        icon: (
          <EmptyStateIllustration>
            <PackageCheck className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
          </EmptyStateIllustration>
        ),
        title: t.packing.empty,
        description: t.packing.emptyDescription,
      }}
    />
    {labelsId ? (
      <CreateLabelsDialog
        pickListId={labelsId}
        open
        onOpenChange={(next) => {
          if (!next) setLabelsId(null);
        }}
      />
    ) : null}
    <ConfirmDialog
      open={Boolean(shipId)}
      onOpenChange={(next) => {
        if (!next) setShipId(null);
      }}
      title={t.packing.markShipped}
      description={t.packing.markShippedDescription}
      confirmLabel={t.packing.markShipped}
      loading={ship.isPending}
      onConfirm={markShipped}
    />
    </>
  );
}

export default function WeldStashPackingPage() {
  return (
    <Suspense fallback={<StashListSkeleton />}>
      <PackingPageContent />
    </Suspense>
  );
}
