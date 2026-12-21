import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Tabs, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { RowNumberChip, RowText, RowTitle, StatusChip } from '@/components/accounting/weldbooks-row-cells';
import {
  useDeleteDimensionValue,
  useDimensionValues,
  useUpdateDimensionValue,
} from '@/hooks/queries/use-accounting-queries';
import type { DimensionKind, DimensionValue } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { DimensionFormDialog } from './dimension-form-dialog';
import { buildDimensionRows } from './dimension-tree';

/** A dimension value as a list row: where it sits in the tree and what its parent is called. */
interface DimensionListRow {
  id: string;
  value: DimensionValue;
  depth: number;
  name: string;
  parentName: string;
}

/** 409: the value is on bookings or has children. */
function isConflict(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: number }).status === 409;
}

/**
 * Classes and locations: the Dimensions tab of Settings → Apps → WeldBooks. Values tag invoice, bill and journal
 * lines; any financial report can be filtered by them. A value that is on a
 * booking can't be deleted, only deactivated.
 */
export default function DimensionsPage() {
  const { t } = useI18n();
  const td = t.weldbooksUs.setup.dimensions;
  const canCreate = useCan('accounts:create');
  const canUpdate = useCan('accounts:update');
  const canDelete = useCan('accounts:delete');

  const [dimension, setDimension] = useState<DimensionKind>('class');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState<{ value: DimensionValue | null } | null>(null);
  const [toDelete, setToDelete] = useState<DimensionValue | null>(null);
  const [inUse, setInUse] = useState<DimensionValue | null>(null);

  const query = useDimensionValues({ dimension, limit: 500 });
  const updateValue = useUpdateDimensionValue();
  const deleteValue = useDeleteDimensionValue();
  const values = useMemo(() => query.data ?? [], [query.data]);

  const nameOf = useCallback(
    (id: string | null) => (id ? (values.find((v) => v.id === id)?.name ?? '') : ''),
    [values],
  );

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const visible = values.filter(
      (v) =>
        (showInactive || v.isActive) &&
        (!term || v.name.toLowerCase().includes(term) || (v.code ?? '').toLowerCase().includes(term)),
    );
    return buildDimensionRows(visible).map<DimensionListRow>(({ value, depth }) => ({
      id: value.id,
      value,
      depth,
      name: value.name,
      parentName: nameOf(value.parentId),
    }));
  }, [values, search, showInactive, nameOf]);

  const setActive = async (value: DimensionValue, isActive: boolean) => {
    try {
      await updateValue.mutateAsync({ id: value.id, data: { isActive } });
      toast.success(isActive ? td.activated : td.deactivated);
    } catch (err) {
      toast.error(td.saveFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    const target = toDelete;
    try {
      await deleteValue.mutateAsync(target.id);
      toast.success(td.deleted);
      setToDelete(null);
    } catch (err) {
      setToDelete(null);
      if (isConflict(err)) setInUse(target);
      else toast.error(td.deleteFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const copy = dimension === 'class' ? { add: td.addClass, empty: td.emptyClasses } : { add: td.addLocation, empty: td.emptyLocations };
  const canManage = canUpdate || canDelete;
  const emptyTitle = values.length > 0 ? td.noMatches : copy.empty;

  const columns: ListTableColumn<DimensionListRow>[] = [
    {
      id: 'name',
      header: td.colName,
      width: 'min-w-[200px] flex-1',
      cell: ({ value, depth }) => (
        <div className={cn('flex min-w-0 items-center gap-2', !value.isActive && 'opacity-60')}>
          {depth > 0 ? <span aria-hidden="true" className="flex-shrink-0" style={{ width: `${depth * 1.25}rem` }} /> : null}
          {value.code ? <RowNumberChip>{value.code}</RowNumberChip> : null}
          <RowTitle>{value.name}</RowTitle>
        </div>
      ),
    },
    {
      id: 'parent',
      header: td.colParent,
      width: 'w-[200px]',
      cell: ({ parentName }) => <RowText>{parentName}</RowText>,
    },
    {
      id: 'status',
      header: td.colStatus,
      width: 'w-[110px]',
      cell: ({ value }) => (
        <StatusChip tone={value.isActive ? 'green' : 'gray'}>{value.isActive ? td.active : td.inactive}</StatusChip>
      ),
    },
  ];

  const actions: ListTableAction<DimensionListRow>[] = [
    {
      id: 'edit',
      label: td.edit,
      icon: Pencil,
      hidden: () => !canUpdate,
      onClick: ({ value }) => setForm({ value }),
    },
    {
      id: 'deactivate',
      label: td.deactivate,
      icon: Power,
      hidden: ({ value }) => !canUpdate || !value.isActive,
      onClick: ({ value }) => void setActive(value, false),
    },
    {
      id: 'activate',
      label: td.activate,
      icon: Power,
      hidden: ({ value }) => !canUpdate || value.isActive,
      onClick: ({ value }) => void setActive(value, true),
    },
    {
      id: 'delete',
      label: td.delete,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: canUpdate,
      hidden: () => !canDelete,
      onClick: ({ value }) => setToDelete(value),
    },
  ];

  if (query.isError) {
    return (
      <div className="flex flex-col items-center gap-3 p-10 text-center">
        <AlertCircle className="h-8 w-8 text-destructive" aria-hidden />
        <p className="text-sm text-muted-foreground">{td.loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          {td.retry}
        </Button>
      </div>
    );
  }

  return (
    <>
      {!canCreate && !canUpdate ? (
        <p className="m-4 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{td.noPermission}</p>
      ) : null}

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            <Tabs
              value={dimension}
              onValueChange={(next) => {
                setDimension(next === 'location' ? 'location' : 'class');
                setSearch('');
              }}
            >
              <TabsList className="h-8">
                <TabsTrigger value="class">{td.classes}</TabsTrigger>
                <TabsTrigger value="location">{td.locations}</TabsTrigger>
              </TabsList>
            </Tabs>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={showInactive} onCheckedChange={(checked) => setShowInactive(checked === true)} />
              {td.showInactive}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <ExpandingSearchInput value={search} onChange={setSearch} placeholder={td.search} />
            {canCreate ? (
              <Button size="sm" onClick={() => setForm({ value: null })}>
                <Plus />
                {copy.add}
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
            // Framed like the other settings lists, and kept as a table (frame and
            // column headers) with one line inside when there is nothing to list.
            className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
            rowKey={(row) => row.id}
            rowLabel={(row) => row.name}
            onRowClick={canUpdate ? (row) => setForm({ value: row.value }) : undefined}
            actions={canManage ? actions : undefined}
            emptyMessage={<span className="text-sm">{emptyTitle}</span>}
            headerWhenEmpty
          />
        )}
      </div>

      <DimensionFormDialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) setForm(null);
        }}
        dimension={dimension}
        value={form?.value ?? null}
        values={values}
      />

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
        title={td.deleteTitle.replace('{name}', toDelete?.name ?? '')}
        description={td.deleteDescription}
        confirmLabel={td.deleteConfirm}
        cancelLabel={td.cancel}
        variant="destructive"
        loading={deleteValue.isPending}
        onConfirm={confirmDelete}
      />

      <ConfirmDialog
        open={inUse !== null}
        onOpenChange={(open) => {
          if (!open) setInUse(null);
        }}
        title={td.inUseTitle.replace('{name}', inUse?.name ?? '')}
        description={td.inUseDescription}
        confirmLabel={td.deactivateInstead}
        cancelLabel={td.cancel}
        loading={updateValue.isPending}
        onConfirm={async () => {
          if (!inUse) return;
          const target = inUse;
          setInUse(null);
          if (target.isActive) await setActive(target, false);
        }}
      />
    </>
  );
}
