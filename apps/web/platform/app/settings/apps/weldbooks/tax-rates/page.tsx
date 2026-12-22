import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { cn } from '@/lib/utils';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { RowText, RowTitle, StatusChip } from '@/components/accounting/weldbooks-row-cells';
import { useAccountingTaxRates, useDeleteTaxRate, useUpdateTaxRate } from '@/hooks/queries/use-accounting-queries';
import type { TaxRate } from '@/lib/api/domains/weldbooks';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { useI18n } from '@/lib/i18n/provider';
import { TaxRateFormDialog } from './tax-rate-form-dialog';

/** 400 on delete: the rate is on bookings. */
function isInUse(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: number }).status === 400;
}

type TaxRateTexts = ReturnType<typeof useI18n>['t']['weldbooksUs']['setup']['taxRates'];

function taxRateColumns(tr: TaxRateTexts): ListTableColumn<TaxRate>[] {
  const typeLabel = (type: string) => {
    if (type === 'sales') return tr.typeSales;
    return type === 'purchase' ? tr.typePurchase : tr.typeBoth;
  };

  return [
    {
      id: 'name',
      header: tr.colName,
      width: 'min-w-[200px] flex-1',
      cell: (rate) => (
        <div className={cn('flex min-w-0 items-center gap-2', rate.isActive === false && 'opacity-60')}>
          <RowTitle>{rate.name}</RowTitle>
          {rate.isDefault ? <StatusChip tone="gray">{tr.defaultChip}</StatusChip> : null}
        </div>
      ),
    },
    {
      id: 'rate',
      header: tr.colRate,
      width: 'w-[110px]',
      cell: (rate) => <RowText>{`${Number(rate.rate)}%`}</RowText>,
    },
    {
      id: 'type',
      header: tr.colType,
      width: 'w-[170px]',
      cell: (rate) => <RowText>{typeLabel(rate.type)}</RowText>,
    },
    {
      id: 'status',
      header: tr.colStatus,
      width: 'w-[110px]',
      cell: (rate) => (
        <StatusChip tone={rate.isActive === false ? 'gray' : 'green'}>
          {rate.isActive === false ? tr.inactive : tr.active}
        </StatusChip>
      ),
    },
  ];
}

/**
 * The entity's tax rates: a tab of Settings → Apps → WeldBooks, for every jurisdiction but US sales tax (which
 * keeps its rates per jurisdiction). A rate that is on a booking can't be deleted, only deactivated.
 */
export default function TaxRatesPage() {
  const { t } = useI18n();
  const tr = t.weldbooksUs.setup.taxRates;
  const canCreate = useCan('settings:create');
  const canUpdate = useCan('settings:update');
  const canDelete = useCan('settings:delete');

  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState<{ taxRate: TaxRate | null } | null>(null);
  const [toDelete, setToDelete] = useState<TaxRate | null>(null);
  const [inUse, setInUse] = useState<TaxRate | null>(null);

  const { entity, code } = useCurrentJurisdiction();
  const query = useAccountingTaxRates();
  const updateRate = useUpdateTaxRate();
  const deleteRate = useDeleteTaxRate();
  const rates = useMemo(() => query.data?.data ?? [], [query.data]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rates.filter(
      (rate) => (showInactive || rate.isActive !== false) && (!term || rate.name.toLowerCase().includes(term)),
    );
  }, [rates, search, showInactive]);

  const setActive = async (rate: TaxRate, isActive: boolean) => {
    try {
      await updateRate.mutateAsync({ id: rate.id, data: { isActive } });
      toast.success(isActive ? tr.activated : tr.deactivated);
    } catch (err) {
      toast.error(tr.saveFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    const target = toDelete;
    try {
      await deleteRate.mutateAsync(target.id);
      toast.success(tr.deleted);
      setToDelete(null);
    } catch (err) {
      setToDelete(null);
      if (isInUse(err)) setInUse(target);
      else toast.error(tr.deleteFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const columns = useMemo(() => taxRateColumns(tr), [tr]);

  const actions: ListTableAction<TaxRate>[] = [
    {
      id: 'edit',
      label: tr.edit,
      icon: Pencil,
      hidden: () => !canUpdate,
      onClick: (rate) => setForm({ taxRate: rate }),
    },
    {
      id: 'deactivate',
      label: tr.deactivate,
      icon: Power,
      hidden: (rate) => !canUpdate || rate.isActive === false,
      onClick: (rate) => void setActive(rate, false),
    },
    {
      id: 'activate',
      label: tr.activate,
      icon: Power,
      hidden: (rate) => !canUpdate || rate.isActive !== false,
      onClick: (rate) => void setActive(rate, true),
    },
    {
      id: 'delete',
      label: tr.delete,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: canUpdate,
      hidden: () => !canDelete,
      onClick: (rate) => setToDelete(rate),
    },
  ];

  if (query.isError) {
    return (
      <div className="flex flex-col items-center gap-3 p-10 text-center">
        <AlertCircle className="h-8 w-8 text-destructive" aria-hidden />
        <p className="text-sm text-muted-foreground">{tr.loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          {tr.retry}
        </Button>
      </div>
    );
  }

  const inUseInactive = inUse?.isActive === false;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{tr.intro}</p>
      {!canCreate && !canUpdate ? (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{tr.noPermission}</p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={showInactive} onCheckedChange={(checked) => setShowInactive(checked === true)} />
          {tr.showInactive}
        </label>
        <div className="flex items-center gap-2">
          <ExpandingSearchInput value={search} onChange={setSearch} placeholder={tr.search} />
          {canCreate ? (
            <Button size="sm" disabled={!entity || !code || query.isLoading} onClick={() => setForm({ taxRate: null })}>
              <Plus />
              {tr.add}
            </Button>
          ) : null}
        </div>
      </div>

      {query.isLoading ? (
        <PageLoader fullScreen={false} className="min-h-[120px] pb-0" />
      ) : (
        <ListTable
          columns={columns}
          data={rows}
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(rate) => rate.id}
          rowLabel={(rate) => rate.name}
          onRowClick={canUpdate ? (rate) => setForm({ taxRate: rate }) : undefined}
          actions={canUpdate || canDelete ? actions : undefined}
          emptyMessage={<span className="text-sm">{rates.length > 0 ? tr.noMatches : tr.empty}</span>}
          headerWhenEmpty
        />
      )}

      {entity && code ? (
        <TaxRateFormDialog
          open={form !== null}
          onOpenChange={(open) => {
            if (!open) setForm(null);
          }}
          taxRate={form?.taxRate ?? null}
          rates={rates}
          entityId={entity.id}
          jurisdictionCode={code}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
        title={tr.deleteTitle.replace('{name}', toDelete?.name ?? '')}
        description={tr.deleteDescription}
        confirmLabel={tr.deleteConfirm}
        cancelLabel={tr.cancel}
        variant="destructive"
        loading={deleteRate.isPending}
        onConfirm={confirmDelete}
      />

      <ConfirmDialog
        open={inUse !== null}
        onOpenChange={(open) => {
          if (!open) setInUse(null);
        }}
        title={tr.inUseTitle.replace('{name}', inUse?.name ?? '')}
        description={inUseInactive ? tr.inUseInactiveDescription : tr.inUseDescription}
        confirmLabel={inUseInactive || !canUpdate ? tr.close : tr.deactivateInstead}
        cancelLabel={tr.cancel}
        loading={updateRate.isPending}
        onConfirm={async () => {
          if (!inUse) return;
          const target = inUse;
          setInUse(null);
          if (target.isActive !== false && canUpdate) await setActive(target, false);
        }}
      />
    </div>
  );
}
