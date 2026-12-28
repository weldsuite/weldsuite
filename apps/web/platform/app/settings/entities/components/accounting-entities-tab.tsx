/** Settings → Entities — the WeldBooks legal entities (the Accounting tab). */

import { useState } from 'react';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Switch } from '@weldsuite/ui/components/switch';
import { Pencil, Plus } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { useAccountingJurisdictions } from '@/hooks/queries/use-accounting-queries';
import { localToday } from '@/lib/weldbooks/format';
import { korActiveOn, switchedKor, type KorSettings } from '@/lib/weldbooks/nl-invoice';
import { DEFAULT_TERMINOLOGY } from '@/lib/weldbooks/jurisdiction';
import { RowText, RowTitle } from '@/components/accounting/weldbooks-row-cells';
import { weldbooksApi } from '@/lib/api/weldbooks-client';
import { useI18n } from '@/lib/i18n/provider';

interface EntityRow {
  id: string;
  name: string;
  legalName?: string | null;
  entityType?: string | null;
  jurisdictionCode: string;
  baseCurrency: string;
  locale: string;
  isDefault?: boolean | null;
  isActive?: boolean | null;
  taxIdentifiers?: {
    vatNumber?: string;
    registrationNumber?: string;
  } | null;
  jurisdictionSettings?: {
    kor?: KorSettings;
    [key: string]: unknown;
  } | null;
}

export function AccountingEntitiesTab() {
  const navigate = useRowNavigate();
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const te = t.accounting.entities;

  const [search, setSearch] = useState('');
  const { data = [], isLoading, error, refetch } = useQuery<EntityRow[]>({
    queryKey: ['accounting', 'entities'],
    queryFn: async () => {
      const res = await weldbooksApi.get<{ data: EntityRow[] } | EntityRow[]>('/accounting-entities');
      return Array.isArray(res) ? res : res.data ?? [];
    },
  });

  const { data: jurisdictions = [] } = useAccountingJurisdictions();
  const canCreate = useCan('entities:create');
  const canUpdate = useCan('entities:update');
  const jurisdictionOf = (e: EntityRow) =>
    jurisdictions.find((j) => j.code.toUpperCase() === e.jurisdictionCode?.toUpperCase());
  const tt = t.accounting.terminology;
  // US legal forms have their own labels; the other jurisdictions keep the short code.
  const usTypeLabels = t.weldbooksUs.setup.entityTypes as Record<string, string>;
  const typeLabels = t.accounting.entityTypes as Record<string, string>;
  const entityTypeLabel = (type: string) => usTypeLabels[type] ?? typeLabels[type] ?? type.toUpperCase();

  const korMutation = useMutation({
    mutationFn: async ({ entity, enabled }: { entity: EntityRow; enabled: boolean }) => {
      const jurisdictionSettings = {
        ...entity.jurisdictionSettings,
        kor: switchedKor(entity.jurisdictionSettings?.kor, enabled, localToday()),
      };
      await weldbooksApi.patch(`/accounting-entities/${entity.id}`, { jurisdictionSettings });
      return enabled;
    },
    onSuccess: (enabled) => {
      queryClient.invalidateQueries({ queryKey: ['accounting', 'entities'] });
      toast.success(enabled ? te.korToggleOn : te.korToggleOff);
    },
    onError: () => toast.error(te.korUpdateFailed),
  });

  const openEntity = (e: EntityRow) => navigate({ to: '/settings/entities/$id/edit', params: { id: e.id } });
  const openCreate = () => navigate({ to: '/settings/entities/add' });

  const columns: ListTableColumn<EntityRow>[] = [
    {
      id: 'name',
      header: te.colName,
      width: 'min-w-[160px] flex-1',
      // The legal name sits under the title: a column of its own does not fit the settings width.
      cell: (e) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <RowTitle
              chips={
                <>
                  {e.isDefault ? <SoftBadge tone="success">{te.badgeDefault}</SoftBadge> : null}
                  {e.isActive === false ? <SoftBadge tone="neutral">{te.badgeInactive}</SoftBadge> : null}
                </>
              }
            >
              {e.name}
            </RowTitle>
          </div>
          {e.legalName ? <RowText className="text-xs">{e.legalName}</RowText> : null}
        </div>
      ),
    },
    {
      id: 'jurisdiction',
      header: te.colJurisdiction,
      width: 'w-[130px]',
      // Narrow tables (a phone) keep the name, the switch and the menu.
      className: 'hidden @lg:flex',
      cell: (e) => (
        <div className="min-w-0">
          <RowText>{`${e.jurisdictionCode} · ${e.baseCurrency}`}</RowText>
          {e.entityType ? <RowText className="text-xs">{entityTypeLabel(e.entityType)}</RowText> : null}
        </div>
      ),
    },
    {
      id: 'taxIds',
      header: te.colTaxIds,
      width: 'min-w-[170px] flex-1',
      className: 'hidden @xl:flex',
      cell: (e) => {
        const terminology = jurisdictionOf(e)?.terminology ?? DEFAULT_TERMINOLOGY;
        const parts = [
          e.taxIdentifiers?.vatNumber ? `${tt.taxId[terminology.taxId]}: ${e.taxIdentifiers.vatNumber}` : null,
          e.taxIdentifiers?.registrationNumber
            ? `${tt.registrationId[terminology.registrationId]}: ${e.taxIdentifiers.registrationNumber}`
            : null,
        ].filter((part): part is string => part !== null);
        // One under the other: side by side the second was cut off.
        return (
          <div className="min-w-0">
            {parts.map((part) => (
              <RowText key={part} className="text-xs">
                <span title={part}>{part}</span>
              </RowText>
            ))}
          </div>
        );
      },
    },
    // Only when some entity's jurisdiction has a small-business scheme (the Dutch KOR).
    ...(data.some((e) => jurisdictionOf(e)?.features.smallBusinessScheme)
      ? [
          {
            id: 'kor',
            header: te.colKor,
            width: 'w-[64px] @lg:w-[110px]',
            cell: (e: EntityRow) =>
              jurisdictionOf(e)?.features.smallBusinessScheme ? (
                <div title={korActiveOn(e.jurisdictionSettings?.kor, localToday()) ? te.korEnabled : te.korDisabled}>
                  <Switch
                    aria-label={te.colKor}
                    onClick={(ev) => ev.stopPropagation()}
                    checked={korActiveOn(e.jurisdictionSettings?.kor, localToday())}
                    disabled={!canUpdate || korMutation.isPending}
                    onCheckedChange={(enabled) => korMutation.mutate({ entity: e, enabled })}
                  />
                </div>
              ) : null,
          },
        ]
      : []),
  ];

  const actions: ListTableAction<EntityRow>[] = canUpdate
    ? [{ id: 'edit', label: te.editEntity, icon: Pencil, onClick: openEntity }]
    : [];

  const query = search.trim().toLowerCase();
  const rows = query
    ? data.filter((e) => [e.name, e.legalName].some((text) => text?.toLowerCase().includes(query)))
    : data;

  let list;
  if (isLoading) {
    list = <PageLoader fullScreen={false} className="min-h-[120px] pb-0" />;
  } else if (error) {
    list = <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;
  } else {
    list = (
      <ListTable
        columns={columns}
        data={rows}
        // Like the other settings lists: framed, and kept as a table with one
        // line inside when there is nothing to list.
        className="@container overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        rowKey={(e) => e.id}
        rowLabel={(e) => e.name}
        onRowClick={openEntity}
        actions={actions.length ? actions : undefined}
        emptyMessage={<span className="text-sm">{te.noEntities2}</span>}
        headerWhenEmpty
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-2">
        <ExpandingSearchInput value={search} onChange={setSearch} placeholder={te.colName} />
        {canCreate && (
          <Button size="sm" onClick={openCreate}>
            <Plus />
            {te.newEntity2}
          </Button>
        )}
      </div>
      {list}
    </div>
  );
}
