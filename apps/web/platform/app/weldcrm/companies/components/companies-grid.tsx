
import { useState, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from '@weldsuite/i18n/client';
import { useAppApiClient } from '@/lib/api/use-app-api';
import {
  EntityGrid,
  type EntityGridActions,
  type GridExportView,
  type GridPaginationState,
} from '@/components/entity-grid';
import {
  companyGridConfig,
  companyColumns,
  COMPUTED_COMPANY_COLUMN_IDS,
} from '../config/company-grid-config';
import {
  useUpdateCompany,
  useDeleteCompany,
  useExportCompanies,
  useImportCompanies,
  type Company,
  type ImportCompanyRecord,
  type ExportCompaniesQuery,
} from '@/hooks/queries/use-companies-queries';
import { useCustomFields } from '@/hooks/use-custom-fields';
import { customFieldsToGridColumns } from '@/components/custom-fields/to-grid-columns';
import { useDeleteAttributeDialog } from '@/components/custom-fields/use-delete-attribute-dialog';
import { customFieldsToImportFields } from '@/components/custom-fields/to-import-fields';
import { useGridViewSettings, useCreateCustomField, type CreateCustomFieldData } from '@/hooks/queries/use-settings-queries';
import { FieldDefinitionDialog } from '@/app/settings/custom-fields/field-definition-dialog';
import { exportToCSV, exportToExcel } from '@/components/entity-grid/utils/export-utils';
import {
  useCustomerStatusOptions,
  STATUS_STYLE_MAP,
} from '@/hooks/queries/use-weldcrm-customer-statuses';
import type { StatusStyle } from '@/components/entity-grid';
import { QuickAddCompanyDialog } from './quick-add-company-dialog';
import { useCompanyDeleteGuard } from '@/components/objects/company/use-company-delete-guard';
import { ImportEntitiesDialog } from '@/components/import/import-entities-dialog';
import {
  getCompanyImportFields,
  COMPANY_IMPORT_REQUIRE_ONE_OF,
  COMPANY_IMPORT_TEMPLATE_EXAMPLE,
} from '../config/company-import-fields';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { logoDomainForCompany, useRowsWithCompanyLogos } from '@/lib/crm/company-logo';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';
import { useCrmBulkActions } from '@/app/weldcrm/components/use-crm-bulk-actions';
import { translateColumnNames } from '@/lib/crm/crm-labels';

/** The placeholder name the API stores for a company created without one. */
const UNNAMED_COMPANY_PLACEHOLDER = 'Unnamed Company';

interface CompaniesGridProps {
  companies: Company[];
  totalCount: number;
  searchParams?: { search?: string; status?: string; filter?: string; sort?: string; sortDir?: string };
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
  /**
   * When rendering as the member view of a kind='company' list, this swaps
   * the row delete action from "delete the company" to "remove from this
   * list". The destructive global delete is intentionally unreachable in
   * this context — list views must not delete identity rows.
   */
  listContext?: {
    listId: string;
    /** Drives the "Remove from list" copy in the bulk-select delete bar. */
    listName?: string;
    removeMember: (entityId: string) => Promise<void>;
    removeFailedMessage?: string;
  };
  /** Extra controls rendered in the grid toolbar, next to Import/Export. */
  toolbarActions?: React.ReactNode;
}

/** Runs `task` for each id one after another, counting successes and failures. */
async function runSequentially(
  ids: string[],
  task: (id: string) => Promise<unknown>,
): Promise<{ ok: number; fail: number }> {
  let ok = 0;
  let fail = 0;
  for (const id of ids) {
    try {
      await task(id);
      ok++;
    } catch {
      fail++;
    }
  }
  return { ok, fail };
}

export function CompaniesGrid({
  companies,
  totalCount,
  searchParams,
  onLoadMore,
  hasMore,
  isFetchingMore,
  listContext,
  toolbarActions,
}: Readonly<CompaniesGridProps>) {
  const t = useTranslations();
  const updateMut = useUpdateCompany();
  const deleteMut = useDeleteCompany();
  const { describeBulkDelete } = useCompanyDeleteGuard();
  const exportMut = useExportCompanies();
  const importMut = useImportCompanies();
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldcrm/companies');
  // Logos found on the companies' own websites by our API (never a third-party
  // favicon service); companies with an image of their own are skipped.
  const companiesWithLogos = useRowsWithCompanyLogos(companies, logoDomainForCompany);

  // Shares its cache with the grid's Owner-column member picker (same
  // queryKey) — resolves the Owner column's userId to a name for CSV/Excel
  // export instead of writing the raw id.
  const { getClient } = useAppApiClient();
  const { data: teamMembersData } = useQuery({
    queryKey: ['team-members', 'list'],
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: Array<{ userId: string; name: string | null; email?: string | null }> }>(
        '/team-members',
      );
    },
  });
  const memberNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of teamMembersData?.data ?? []) {
      map[m.userId] = m.name?.trim() || m.email || m.userId;
    }
    return map;
  }, [teamMembersData]);

  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  // "Create new attribute" in the Add-column menu opens the same dialog as
  // Settings > Custom fields, fixed to companies.
  const [isCreateAttributeOpen, setIsCreateAttributeOpen] = useState(false);
  const createCustomField = useCreateCustomField();
  const handleCreateAttribute = useCallback(
    async (data: CreateCustomFieldData) => {
      try {
        await createCustomField.mutateAsync({ ...data, entityType: 'company' });
        toast.success(t('crm.companiesGrid.attributeCreated'));
        setIsCreateAttributeOpen(false);
      } catch {
        toast.error(t('crm.companiesGrid.attributeCreateFailed'));
      }
    },
    [createCustomField, t],
  );

  const { data: customFieldDefs } = useCustomFields('company');
  const { requestDelete: requestDeleteAttribute, dialog: deleteAttributeDialog } = useDeleteAttributeDialog();
  const customColumns = useMemo(
    () =>
      customFieldsToGridColumns<Company>(customFieldDefs, {
        getCustomFields: (c) => c.customFields as Record<string, unknown> | null | undefined,
        onDeleteField: requestDeleteAttribute,
      }),
    [customFieldDefs, requestDeleteAttribute],
  );

  // Built-in importable fields + any user-defined custom fields.
  const importFields = useMemo(
    () => [...getCompanyImportFields(t), ...customFieldsToImportFields(customFieldDefs)],
    [t, customFieldDefs],
  );

  // Saved column visibility/widths per user (persisted by EntityGrid on change).
  // `isPending` rather than `isLoading`: while the persisted query cache is
  // still restoring after a reload the query is idle (`isLoading` false) with
  // no data yet, and a grid mounted then starts on the default columns.
  const { data: savedView, isPending: isViewLoading } = useGridViewSettings('company');

  // The Status column's options/labels come from the workspace's configured
  // customer statuses (Settings > WeldCRM > Customer statuses) — the five
  // built-ins plus any custom ones — not the hardcoded 5-value list, so a
  // custom status shows its real label and can be filtered/edited to.
  const { options: statusOptions } = useCustomerStatusOptions();
  // Tags are free-form; suggest the ones other loaded companies already use.
  // Keyed on the joined list so the columns are only rebuilt when the set of
  // tags changes, not on every row update.
  const tagOptionsKey = useMemo(
    () => JSON.stringify([...new Set(companies.flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b))),
    [companies],
  );
  const companyColumnsWithStatus = useMemo(() => {
    const tagOptions = JSON.parse(tagOptionsKey) as string[];
    const selectConfig: Record<string, StatusStyle> = {};
    for (const option of statusOptions) {
      const style = STATUS_STYLE_MAP[option.color] ?? STATUS_STYLE_MAP.gray!;
      selectConfig[option.value] = { label: option.label, color: style.color, bg: style.bg };
    }
    return translateColumnNames(companyColumns, 'companyColumns', t).map((column) => {
      if (column.id === 'name') {
        return {
          ...column,
          getValue: (c: Company) =>
            c.displayName === UNNAMED_COMPANY_PLACEHOLDER ? t('crm.companiesGrid.unnamedCompany') : c.displayName,
        };
      }
      if (column.id === 'tags') return { ...column, options: tagOptions };
      if (column.id === 'status' && statusOptions.length > 0) {
        return { ...column, options: statusOptions.map((o) => o.value), selectConfig };
      }
      return column;
    });
  }, [statusOptions, tagOptionsKey, t]);

  const gridConfig = useMemo(() => ({
    ...companyGridConfig,
    createButtonLabel: t('crm.companiesGrid.newCompany'),
    searchPlaceholder: t('crm.companiesGrid.searchCompanies'),
    columns: [...companyColumnsWithStatus, ...customColumns],
    initialVisibility: savedView?.columnVisibility ?? null,
    initialColumnWidths: savedView?.columnWidths ?? null,
    searchAttributesPlaceholder: t('crm.companiesGrid.searchAttributes'),
    onCreateAttribute: () => setIsCreateAttributeOpen(true),
  }), [companyColumnsWithStatus, customColumns, savedView, t]);

  // Export honors the active view (search/status/supplier/lead + list scope).
  const exportFilter = useMemo<ExportCompaniesQuery>(() => {
    const f: ExportCompaniesQuery = {};
    if (searchParams?.search) f.search = searchParams.search;
    if (searchParams?.status) f.status = searchParams.status;
    if (searchParams?.filter === 'suppliers') f.isSupplier = true;
    else if (searchParams?.filter === 'leads') f.isLead = true;
    if (listContext?.listId) f.listId = listContext.listId;
    return f;
  }, [searchParams, listContext]);

  const handleExport = useCallback(
    async (format: 'csv' | 'xlsx', view: GridExportView<Company>) => {
      try {
        // Every row of the list, then what the table shows of them: its filters and its columns.
        // Export rows come without the computed attributes. A filter on one can only
        // judge the loaded rows, so then the export is of those, as the table is.
        const loaded = new Map(companies.map((company) => [company.id, company.attributes]));
        const exported = await exportMut.mutateAsync(exportFilter);
        const onLoadedOnly = view.filterFields.some((id) => COMPUTED_COMPANY_COLUMN_IDS.has(id));
        const judged = onLoadedOnly ? exported.filter((row) => loaded.has(row.id)) : exported;
        const rows = view.filterRows(judged.map((row) => ({ ...row, attributes: loaded.get(row.id) })));
        if (rows.length === 0) {
          toast.error(t('crm.importExport.exportEmpty'));
          return;
        }
        const stamp = new Date().toISOString().slice(0, 10);
        // Computed columns aren't on export rows (see COMPUTED_COMPANY_COLUMN_IDS).
        const columns = view.columns.filter((c) => !COMPUTED_COMPANY_COLUMN_IDS.has(c.id));
        const exportContext = { memberNameById };
        if (format === 'csv') await exportToCSV(rows, columns, `companies-${stamp}.csv`, exportContext);
        else await exportToExcel(rows, columns, `companies-${stamp}.xlsx`, 'Companies', exportContext);
        toast.success(
          t('crm.importExport.exportSuccess', {
            n: rows.length,
            entity: t('crm.importExport.entityCompanies'),
          }),
        );
      } catch (err) {
        console.error('[CompaniesGrid] export failed:', err);
        toast.error(t('crm.importExport.exportFailed'));
      }
    },
    [exportMut, exportFilter, companies, memberNameById, t],
  );

  const bulk = useCrmBulkActions({ kind: 'company', rows: companies, currentListId: listContext?.listId });

  const actions: EntityGridActions<Company> = useMemo(() => ({
    onAddToList: bulk.onAddToList,
    onSendEmail: bulk.onSendEmail,
    onUpdateEntity: async (id, updates) => {
      try {
        await updateMut.mutateAsync({ id, data: updates as Parameters<typeof updateMut.mutateAsync>[0]['data'] });
        return { success: true };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : t('crm.companiesGrid.updateFailed') };
      }
    },
    onDeleteEntity: async (id) => {
      if (listContext) {
        try {
          await listContext.removeMember(id);
          return { success: true };
        } catch (err) {
          return {
            success: false,
            error: err instanceof Error ? err.message : (listContext.removeFailedMessage ?? t('crm.sharedLabels.removeFromListFailed')),
          };
        }
      }
      try {
        await deleteMut.mutateAsync(id);
        return { success: true };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : t('crm.companiesGrid.deleteFailed') };
      }
    },
    onBulkDelete: async (ids) => {
      if (listContext) {
        const { ok, fail } = await runSequentially(ids, (id) => listContext.removeMember(id));
        if (fail === 0) toast.success(t('crm.companiesGrid.removeFromListSuccess', { count: ok }));
        else toast.error(t('crm.companiesGrid.removeFromListPartial', { succeeded: ok, failed: fail }));
        return;
      }
      const { ok, fail } = await runSequentially(ids, (id) => deleteMut.mutateAsync(id));
      if (fail === 0) toast.success(ok === 1 ? t('crm.companiesGrid.bulkDeleteSuccess', { count: ok }) : t('crm.companiesGrid.bulkDeleteSuccessPlural', { count: ok }));
      else toast.error(t('crm.companiesGrid.bulkDeletePartial', { succeeded: ok, failed: fail }));
    },
    // Leaving a list touches no deals; deleting names the companies that still have open ones (TASK-1040).
    describeBulkDelete: listContext
      ? undefined
      : (ids) => describeBulkDelete(ids, (id) => companies.find((company) => company.id === id)?.displayName),
    onRowClick: (company) => {
      // Open in object panel (URL syncs via useObjectPanelUrlSync above).
      openObjectPanel({ type: 'company', id: company.id });
    },
    // In a list context the page's "Add company" picker is the single entry
    // point (it can both add existing companies and create new ones inline),
    // so the grid's own "New company" button is suppressed.
    onCreateEntity: listContext ? undefined : () => setIsQuickAddOpen(true),
    onImport: () => setIsImportOpen(true),
    onExportCSV: (view) => handleExport('csv', view),
    onExportExcel: (view) => handleExport('xlsx', view),
  }), [updateMut, deleteMut, describeBulkDelete, companies, openObjectPanel, t, listContext, handleExport, bulk.onAddToList, bulk.onSendEmail]);

  const pagination: GridPaginationState = {
    page: 1,
    pageSize: 50,
    totalCount,
    totalPages: 1,
    hasMore,
  };

  return (
    <>
      {isViewLoading ? (
        <EntityGridSkeleton />
      ) : (
        <EntityGrid
          config={gridConfig}
          actions={actions}
          entities={companiesWithLogos}
          pagination={pagination}
          searchParams={searchParams}
          onLoadMore={onLoadMore}
          hasMore={hasMore}
          isFetchingMore={isFetchingMore}
          toolbarActions={toolbarActions}
          availableLists={bulk.availableLists}
          listName={listContext?.listName}
          persistSort={!listContext}
          objectPanel={{ type: 'company' }}
        />
      )}
      {deleteAttributeDialog}
      <QuickAddCompanyDialog open={isQuickAddOpen} onOpenChange={setIsQuickAddOpen} />
      <FieldDefinitionDialog
        open={isCreateAttributeOpen}
        onOpenChange={setIsCreateAttributeOpen}
        entityType="company"
        field={null}
        onSubmit={(data) => void handleCreateAttribute(data as CreateCustomFieldData)}
        isPending={createCustomField.isPending}
      />
      <ImportEntitiesDialog
        open={isImportOpen}
        onOpenChange={setIsImportOpen}
        entityLabel={t('crm.importExport.entityCompanies')}
        fields={importFields}
        requireOneOf={COMPANY_IMPORT_REQUIRE_ONE_OF}
        requiredForCreate={['name']}
        templateExample={COMPANY_IMPORT_TEMPLATE_EXAMPLE}
        templateName="companies"
        tips={[t('crm.importExport.tip1'), t('crm.importExport.tip2'), t('crm.importExport.tip3')]}
        onImportBatch={(records) => importMut.mutateAsync(records as ImportCompanyRecord[])}
      />
    </>
  );
}
