/**
 * Reorder: the plans that need a purchase, grouped by supplier. The suggested
 * quantity is editable per row; selected rows become draft purchase orders.
 */

import { useMemo, useState } from 'react';
import { BellOff, PackageSearch, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import type { ReplenishmentPlan } from '@weldsuite/app-api-client/schemas/replenishment';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { ListTable, type ListTableColumn, type ListTableGroup } from '@weldsuite/ui/components/list-table';
import { StashReplenishmentRowsSkeleton } from '@/app/weldstash/skeletons';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useDebounce } from '@/hooks/use-debounce';
import { useShiftRangeSelect } from '@/hooks/use-shift-range-select';
import { getLocale, getTranslations } from '@/lib/i18n';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { plural } from '@/lib/i18n/plural';
import { useDismissPlan, useInfinitePlans } from '@/hooks/queries/use-replenishment-queries';
import { useWeldstashSuppliersById } from '@/hooks/queries/use-weldstash-queries';
import { formatDate, formatMoney, formatNumber } from '../../lib/numbers';
import { NarrowDetails, labelled } from '../../components/narrow-details';
import { OdooManagedBadge } from '../../components/odoo-managed-badge';
import { addDays, effectiveQuantity, formatTotals, groupBySupplier, lineValue, quantityHint, todayUtc, totalsByCurrency, urgencyOf } from '../lib/reorder';
import { CreateOrdersDialog } from './create-orders-dialog';
import { EMPTY_PLAN_FILTERS, PlanFilters, planFilterQuery, type PlanFilterState } from './plan-filters';

const SNOOZE_DAYS = [7, 30] as const;

interface ReorderTabProps {
  /** Opens the item panel for a plan. */
  onOpenPlan: (planId: string) => void;
  /** Switches to the Settings tab (the CSV import lives there). */
  onOpenSettings: () => void;
}

/**
 * The quantity to order for a row. Emptied, it counts as 0 but stays empty
 * until the field is left, so a new number isn't typed behind a zero.
 */
function OrderQuantityInput({
  label,
  value,
  disabled,
  onChange,
}: Readonly<{ label: string; value: number; disabled: boolean; onChange: (value: number) => void }>) {
  const [emptied, setEmptied] = useState(false);
  return (
    <Input
      type="number"
      min="0"
      step="1"
      className="h-7 w-20 text-right tabular-nums"
      aria-label={label}
      value={emptied ? '' : value}
      disabled={disabled}
      onChange={(e) => {
        const typed = e.target.value;
        const next = Math.max(0, Math.floor(Number(typed)));
        setEmptied(typed === '');
        onChange(Number.isFinite(next) ? next : 0);
      }}
      onBlur={() => setEmptied(false)}
    />
  );
}

export function ReorderTab({ onOpenPlan, onOpenSettings }: Readonly<ReorderTabProps>) {
  const t = getTranslations('weldstashReplenishment').reorder;
  const locale = getLocale();
  useWorkspaceFormat(); // re-render when the amount and date format changes
  const { can } = usePermissions();
  const [filters, setFilters] = useState<PlanFilterState>(EMPTY_PLAN_FILTERS);
  const search = useDebounce(filters.search, 300);
  const query = useMemo(() => ({ needsReorder: true, limit: 200, ...planFilterQuery(filters, search) }), [filters, search]);
  const plansQuery = useInfinitePlans(query);
  const dismiss = useDismissPlan();

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [dialogOpen, setDialogOpen] = useState(false);

  const plans = useMemo(() => plansQuery.data?.pages.flatMap((page) => page.data ?? []) ?? [], [plansQuery.data]);
  const today = todayUtc();
  const selectedPlans = plans.filter((p) => selected.has(p.id));
  // Only of the suppliers about to be ordered from: a workspace can have more than one request returns.
  const suppliers = useWeldstashSuppliersById(selectedPlans.flatMap((p) => (p.supplierId ? [p.supplierId] : [])));
  const minimumOrderValues = useMemo(
    () => Object.fromEntries([...suppliers.values()].map((s) => [s.id, s.minimumOrderValue])),
    [suppliers],
  );
  const hasFilters = Object.keys(planFilterQuery(filters, search)).length > 0;
  const canOrder = can('purchase_orders:create');
  const canDismiss = can('inventory:update');

  const toggle = (ids: readonly string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (id) => selected.has(id),
    setSelected: toggle,
  });

  const groups: ListTableGroup<ReplenishmentPlan>[] = groupBySupplier(plans).map((group, index) => {
    const ids = group.plans.map((p) => p.id);
    const allSelected = ids.every((id) => selected.has(id));
    return {
      id: group.supplierId ?? 'none',
      sortOrder: index,
      filter: (row) => (row.supplierId ?? null) === group.supplierId,
      label: (
        <span className="flex items-center gap-3">
          {canOrder && group.supplierId && (
            <Checkbox
              checked={allSelected}
              onCheckedChange={(checked) => toggle(ids, checked === true)}
              aria-label={t.selectGroup.replace('{supplier}', group.supplierName ?? '')}
            />
          )}
          <span className="font-medium">{group.supplierName ?? t.noSupplier}</span>
          {group.supplierId ? (
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {formatTotals(totalsByCurrency(group.plans, edits), locale)}
            </span>
          ) : (
            <span className="text-xs font-normal text-muted-foreground">{t.noSupplierHint}</span>
          )}
        </span>
      ),
      renderCount: (count) => <span className="text-xs text-muted-foreground">{plural(count, t.items, getLocale())}</span>,
    };
  });

  const columns: ListTableColumn<ReplenishmentPlan>[] = [
    ...(canOrder
      ? [
          {
            id: 'select',
            header: '',
            width: 'w-[36px] shrink-0',
            cell: (row: ReplenishmentPlan) => (
              <Checkbox
                checked={selected.has(row.id)}
                disabled={!row.supplierId}
                onCheckedChange={(checked) => toggle([row.id], checked === true)}
                {...checkboxProps(row.id)}
                aria-label={t.selectRow.replace('{product}', row.productName ?? '')}
              />
            ),
          } satisfies ListTableColumn<ReplenishmentPlan>,
        ]
      : []),
    {
      id: 'product',
      header: t.columns.product,
      width: 'flex-1 min-w-0 @[768px]/list:min-w-[170px]',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">
            {row.productName}
            {row.variantName && <span className="font-normal text-muted-foreground"> · {row.variantName}</span>}
          </span>
          {row.productSku && <span className="truncate text-xs text-muted-foreground">{row.productSku}</span>}
          <NarrowDetails items={[labelled(t.columns.runsOut, formatDate(row.stockoutDate, locale)), row.warehouseName]} />
        </span>
      ),
    },
    {
      id: 'warehouse',
      header: t.columns.warehouse,
      width: 'w-[130px] shrink-0 hidden @[880px]/list:flex',
      cell: (row) => (
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="max-w-full truncate">{row.warehouseName}</span>
          {row.warehouseManagedByConnectionId && <OdooManagedBadge />}
        </span>
      ),
    },
    { id: 'available', header: t.columns.available, width: 'w-[80px] shrink-0 hidden @[768px]/list:flex', align: 'right', accessor: (row) => row.onHand - row.allocated },
    { id: 'incoming', header: t.columns.incoming, width: 'w-[80px] shrink-0 hidden @[1190px]/list:flex', align: 'right', accessor: (row) => row.incoming },
    { id: 'perDay', header: t.columns.perDay, width: 'w-[70px] shrink-0 hidden @[1480px]/list:flex', align: 'right', accessor: (row) => formatNumber(row.avgDailyDemand, 1, locale) },
    { id: 'cover', header: t.columns.cover, width: 'w-[80px] shrink-0 hidden @[1095px]/list:flex', align: 'right', accessor: (row) => formatNumber(row.daysOfCover, 0, locale) },
    {
      id: 'runsOut',
      header: t.columns.runsOut,
      width: 'w-[170px] shrink-0 hidden @[768px]/list:flex',
      cell: (row) => {
        const urgency = urgencyOf(row, today);
        return (
          <span className="flex items-center gap-2">
            <span className="tabular-nums">{formatDate(row.stockoutDate, locale)}</span>
            {urgency && (
              <SoftBadge tone={urgency === 'review' ? 'warning' : 'danger'}>{t.urgency[urgency]}</SoftBadge>
            )}
          </span>
        );
      },
    },
    { id: 'reorderPoint', header: t.columns.reorderPoint, width: 'w-[80px] shrink-0 hidden @[1395px]/list:flex', align: 'right', accessor: (row) => row.reorderPoint ?? '' },
    {
      id: 'suggested',
      header: t.columns.suggested,
      width: 'w-[88px] shrink-0 @[768px]/list:w-[110px]',
      align: 'right',
      cell: (row) => {
        const quantity = effectiveQuantity(row, edits);
        const hint = quantityHint(row, quantity);
        return (
          <span className="flex flex-col items-end gap-0.5">
            <OrderQuantityInput
              label={t.quantityFor.replace('{product}', row.productName ?? '')}
              value={quantity}
              disabled={!canOrder}
              onChange={(value) => setEdits((current) => ({ ...current, [row.id]: value }))}
            />
            {hint && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                {hint === 'below_minimum' ? t.hintMinimum.replace('{count}', String(row.minOrderQty)) : t.hintMultiple.replace('{count}', String(row.orderMultiple))}
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: 'unitCost',
      header: t.columns.unitCost,
      width: 'w-[90px] shrink-0 hidden @[1300px]/list:flex',
      align: 'right',
      accessor: (row) => (row.unitCost ? formatMoney(row.unitCost, row.currency, locale) : ''),
    },
    {
      id: 'value',
      header: t.columns.value,
      width: 'w-[100px] shrink-0 hidden @[1000px]/list:flex',
      align: 'right',
      cell: (row) => (
        <span className="tabular-nums">{row.unitCost ? formatMoney(lineValue(row, effectiveQuantity(row, edits)), row.currency, locale) : ''}</span>
      ),
    },
  ];

  const snooze = async (plan: ReplenishmentPlan, days: number) => {
    try {
      await dismiss.mutateAsync({ id: plan.id, data: { until: addDays(todayUtc(), days) + 'T00:00:00.000Z' } });
      toast.success(t.toastSnoozed.replace('{days}', String(days)));
      toggle([plan.id], false);
    } catch (err) {
      toast.error((err as Error).message || t.snoozeFailed);
    }
  };

  const valueOfSelection = formatTotals(totalsByCurrency(selectedPlans, edits), locale);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <PlanFilters state={filters} onChange={setFilters} />
        {canOrder && (
          <div className="flex items-center gap-3">
            {selectedPlans.length > 0 && (
              <span className="text-sm text-muted-foreground tabular-nums">
                {plural(selectedPlans.length, t.selected, getLocale()).replace(
                  '{value}',
                  valueOfSelection,
                )}
              </span>
            )}
            <Button size="sm" disabled={selectedPlans.length === 0} onClick={() => setDialogOpen(true)}>
              <ShoppingCart className="mr-1 size-4" />
              {t.createOrders}
            </Button>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {plansQuery.isLoading && <StashReplenishmentRowsSkeleton />}
        {plansQuery.isError && (
          <div className="p-6">
            <ErrorState
              message={(plansQuery.error as Error)?.message || t.loadError}
              onRetry={() => void plansQuery.refetch()}
              retryLabel={t.retry}
            />
          </div>
        )}
        {!plansQuery.isLoading && !plansQuery.isError && plans.length === 0 && (
          <div className="p-6">
            <EmptyState
              icon={hasFilters ? PackageSearch : BellOff}
              title={hasFilters ? t.noMatchTitle : t.emptyTitle}
              description={hasFilters ? t.noMatchDescription : t.emptyDescription}
              action={
                hasFilters ? undefined : (
                  <Button variant="outline" size="sm" onClick={onOpenSettings}>
                    {t.emptyAction}
                  </Button>
                )
              }
            />
          </div>
        )}
        {plans.length > 0 && (
          <>
            {plans.some((p) => p.confidence !== 'ok') && (
              <div className="px-4 pt-3">
                <InfoBanner variant="tip" action={<Button size="sm" variant="outline" onClick={onOpenSettings}>{t.lowDataAction}</Button>}>
                  {t.lowData}
                </InfoBanner>
              </div>
            )}
            <div className="@container/list">
              <ListTable<ReplenishmentPlan>
                columns={columns}
                data={plans}
                rowKey={(row) => row.id}
                onRowClick={(row) => onOpenPlan(row.id)}
                rowLabel={(row) => row.productName ?? row.id}
                groups={groups}
                dense
                columnGap="gap-2 @[768px]/list:gap-4"
                actions={
                  canDismiss
                    ? SNOOZE_DAYS.map((days) => ({
                        id: `snooze-${days}`,
                        label: t.snooze.replace('{days}', String(days)),
                        onClick: (row: ReplenishmentPlan) => void snooze(row, days),
                      }))
                    : undefined
                }
              />
            </div>
            {plansQuery.hasNextPage && (
              <div className="flex justify-center p-4">
                <Button variant="outline" size="sm" disabled={plansQuery.isFetchingNextPage} onClick={() => void plansQuery.fetchNextPage()}>
                  {t.loadMore}
                </Button>
              </div>
            )}
            <p className="px-4 pb-4 text-xs text-muted-foreground">{t.footnote}</p>
          </>
        )}
      </div>

      {dialogOpen && (
        <CreateOrdersDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          plans={selectedPlans}
          edits={edits}
          minimumOrderValues={minimumOrderValues}
          onCreated={() => {
            setSelected(new Set());
            setEdits({});
          }}
        />
      )}
    </div>
  );
}
