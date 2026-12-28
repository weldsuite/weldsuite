/**
 * Settings > Apps > WeldStash > Carriers: the PostNL and DHL Parcel accounts
 * that create labels. Served by the Rust backend only (`stash-shipping`).
 */

import { useState } from 'react';
import { CheckCircle2, Pencil, Plug, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { CarrierAccount } from '@weldsuite/app-api-client/schemas/shipping';
import {
  useCarrierCatalog,
  useCarriers,
  useDeleteCarrier,
  useTestCarrier,
  useUpdateCarrier,
} from '@/hooks/queries/use-shipping-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { getTranslations } from '@/lib/i18n';
import { ShippingErrorNotice } from '@/app/weldstash/shipping/components/shipping-error-notice';
import { CarrierDialog } from './carrier-dialog';

/** The masked credentials in one line, such as `apiKey ••••abcd`. */
function maskedCredentials(carrier: CarrierAccount): string {
  return Object.entries(carrier.credentials)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key} ${value}`)
    .join(' · ');
}

/** The carrier accounts table's columns. */
function carrierColumns(): ListTableColumn<CarrierAccount>[] {
  const ts = getTranslations('weldstash').shipping;
  const t = ts.carriers;
  return [
    {
      id: 'carrier',
      header: t.colCarrier,
      width: 'w-[110px]',
      cell: (row) => <span className="font-medium">{row.carrierName}</span>,
    },
    {
      id: 'name',
      header: t.colName,
      width: 'min-w-[120px] flex-1',
      // The saved credentials sit under the name: a column of their own does not fit the settings width.
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate">{row.name}</p>
          {row.contract !== 'weldsuite' && (
            <p className="truncate font-mono text-xs text-muted-foreground">
              <span className="sr-only">{t.colCredentials}: </span>
              {row.hasCredentials ? maskedCredentials(row) : t.noCredentials}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'contract',
      header: t.colContract,
      width: 'w-[130px]',
      className: 'hidden @lg:flex',
      cell: (row) => <SoftBadge tone={row.contract === 'weldsuite' ? 'success' : 'neutral'}>{ts.contracts[row.contract]}</SoftBadge>,
    },
    {
      id: 'status',
      header: t.colStatus,
      width: 'w-[150px]',
      className: 'hidden @md:flex',
      cell: (row) => (
        <span className="flex flex-wrap gap-1">
          {row.isDefault ? <SoftBadge tone="success">{t.default}</SoftBadge> : null}
          <SoftBadge tone={row.isActive ? 'neutral' : 'warning'}>{row.isActive ? t.active : t.inactive}</SoftBadge>
          {row.settings.sandbox ? <SoftBadge tone="warning">{t.sandbox}</SoftBadge> : null}
        </span>
      ),
    },
  ];
}

export function CarriersSection() {
  const ts = getTranslations('weldstash').shipping;
  const t = ts.carriers;
  const { can } = usePermissions();
  const canRead = can('weldstash:carriers:read');
  const canCreate = can('weldstash:carriers:create');
  const canUpdate = can('weldstash:carriers:update');
  const canDelete = can('weldstash:carriers:delete');

  const carriers = useCarriers(canRead);
  const catalog = useCarrierCatalog(canRead);
  const update = useUpdateCarrier();
  const test = useTestCarrier();
  const remove = useDeleteCarrier();
  const [dialog, setDialog] = useState<{ carrier?: CarrierAccount } | null>(null);
  const [deleting, setDeleting] = useState<CarrierAccount | null>(null);
  const [testError, setTestError] = useState<unknown>(null);

  if (!isFeatureAvailable('stash-shipping') || !canRead) return null;

  const rows = carriers.data ?? [];

  const runTest = (carrier: CarrierAccount) => {
    setTestError(null);
    test.mutate(carrier.id, {
      onSuccess: (result) => (result.ok ? toast.success(t.testOk) : toast.error(t.testFailed)),
      onError: (err) => {
        setTestError(err);
        toast.error(t.testFailed);
      },
    });
  };

  const makeDefault = (carrier: CarrierAccount) =>
    update.mutate(
      { id: carrier.id, data: { isDefault: true } },
      {
        onSuccess: () => toast.success(t.defaultSet),
        onError: (err) => toast.error((err as Error).message || t.actionFailed),
      },
    );

  const doDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(t.deleted);
      setDeleting(null);
    } catch (err) {
      toast.error((err as Error).message || t.actionFailed);
    }
  };

  const columns = carrierColumns();

  return (
    <SectionCard
      title={t.title}
      description={t.description}
      action={
        canCreate ? (
          <Button size="sm" variant="outline" onClick={() => setDialog({})} disabled={!catalog.data}>
            <Plug aria-hidden="true" />
            {t.connect}
          </Button>
        ) : undefined
      }
    >
      {carriers.isLoading && <InlineSpinner className="py-6" />}
      {carriers.isError && <ErrorState message={(carriers.error as Error)?.message || t.loadError} onRetry={() => void carriers.refetch()} />}
      {carriers.data && (
        <ListTable<CarrierAccount>
          columns={columns}
          data={rows}
          className="@container overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          emptyMessage={<span className="text-sm">{t.empty}</span>}
          headerWhenEmpty
          rowKey={(row) => row.id}
          rowLabel={(row) => t.actions.replace('{name}', row.name)}
          dense
          actions={[
            { id: 'edit', label: t.edit, icon: Pencil, hidden: () => !canUpdate, onClick: (row) => setDialog({ carrier: row }) },
            { id: 'test', label: t.test, icon: CheckCircle2, disabled: () => test.isPending, hidden: (row) => row.contract === 'weldsuite' || !canUpdate, onClick: runTest },
            { id: 'default', label: t.setDefault, icon: Star, hidden: (row) => row.isDefault || !row.isActive || !canUpdate, onClick: makeDefault },
            { id: 'delete', label: t.delete, icon: Trash2, variant: 'destructive', hidden: () => !canDelete, onClick: (row) => setDeleting(row) },
          ]}
        />
      )}
      {testError ? <div className="mt-3"><ShippingErrorNotice error={testError} title={t.testFailed} /></div> : null}
      {dialog && catalog.data ? (
        <CarrierDialog open onOpenChange={(open) => !open && setDialog(null)} catalog={catalog.data} carrier={dialog.carrier} />
      ) : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t.deleteTitle}
        description={t.deleteDescription.replace('{name}', deleting?.name ?? '')}
        confirmLabel={t.delete}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={doDelete}
      />
    </SectionCard>
  );
}
