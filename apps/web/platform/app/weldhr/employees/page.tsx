/** WeldHR employee directory: search, department filter, status groups, cursor-paginated list, "New employee". */

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { Users } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { HrEmployeeListItem } from '@weldsuite/app-api-client/domains/weldhr';
import { useDebounce } from '@/hooks/use-debounce';
import { PanelEntityList, type ColumnDef, type FilterConfig, type ActiveFilter, type GroupConfig } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { HR_EMPLOYEE_PANEL_TYPE } from '@/components/objects/hr-employee/hr-employee-tabs';
import { useHrDepartments, useHrEmployees } from '@/hooks/queries/use-weldhr-queries';
import { cn } from '@/lib/utils';
import { HR_COL, HrListContainer, emptyIcon, useHrBreadcrumbs } from '../components/page-kit';
import { EmployeeAvatar, StatusBadge, formatDate } from '../components/shared';
import { EmployeeColumnsMenu, customFiltersOf, useEmployeeCustomFields } from './components/custom-field-columns';
import { ExportEmployeesButton } from './components/export-employees';
import { CreateEmployeeDialog } from './components/create-employee-dialog';

/**
 * With custom columns the list keeps the room its own columns have, and
 * scrolls sideways for the rest. A phone doesn't show custom columns.
 */
const CUSTOM_COLUMNS_CLASS =
  '@2xl:overflow-x-auto @2xl:[&>*]:min-w-[calc(min(100cqw,960px)+var(--custom-columns)*146px)]';

export default function WeldHrEmployeesPage() {
  const t = useTranslations();
  useHrBreadcrumbs({ label: t('weldhr.employees.title') });
  // An employee opens in the object panel; `?stack=` keeps it deep-linkable.
  useObjectPanelUrlSync('/weldhr/employees');
  const { open: openPanel } = useObjectPanel();
  const { can } = usePermissions();
  const canCreate = can('employees:create') || can('employees:manage');

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [rows, setRows] = useState<HrEmployeeListItem[]>([]);
  const [creating, setCreating] = useState(false);
  useCreateIntent(() => setCreating(true), { ready: canCreate });

  const { data: departments } = useHrDepartments();
  const custom = useEmployeeCustomFields();
  const departmentId = filters.find((f) => f.field === 'department')?.value;
  // As text, so that a pill without a value yet doesn't ask the server again.
  const customFilter = JSON.stringify(customFiltersOf(filters));

  useEffect(() => {
    setCursor(undefined);
  }, [debouncedSearch, departmentId, customFilter]);

  /** What the list and its export ask for. */
  const query = useMemo(
    () => ({
      search: debouncedSearch || undefined,
      departmentId: departmentId || undefined,
      customFilter: JSON.parse(customFilter) as string[],
    }),
    [debouncedSearch, departmentId, customFilter],
  );
  const params = useMemo(() => ({ ...query, limit: 25, cursor }), [query, cursor]);

  const { data, isLoading, isFetching, error } = useHrEmployees(params);

  useEffect(() => {
    if (!data) return;
    setRows((prev) => (cursor ? [...prev, ...data.data] : data.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const hasMore = data?.pagination?.hasMore ?? false;

  const filterConfigs: FilterConfig[] = [
    {
      field: 'department',
      label: t('weldhr.employees.filters.departmentLabel'),
      options: (departments ?? []).map((dep) => ({ value: dep.id, label: dep.name })),
    },
    ...custom.filterConfigs,
  ];

  // Employee status is a closed enum (no catch-all group needed, unlike an
  // open-ended workflow status): group so every status stays visible without
  // a separate scope toggle, the way WeldBooks groups invoices by status.
  const groups: GroupConfig<HrEmployeeListItem>[] = [
    { id: 'onboarding', label: t('weldhr.status.employee.onboarding'), sortOrder: 1, filter: (e) => e.status === 'onboarding' },
    { id: 'active', label: t('weldhr.status.employee.active'), sortOrder: 2, filter: (e) => e.status === 'active' },
    { id: 'on_leave', label: t('weldhr.status.employee.on_leave'), sortOrder: 3, filter: (e) => e.status === 'on_leave' },
    { id: 'offboarding', label: t('weldhr.status.employee.offboarding'), sortOrder: 4, filter: (e) => e.status === 'offboarding' },
    { id: 'terminated', label: t('weldhr.status.employee.terminated'), sortOrder: 5, filter: (e) => e.status === 'terminated' },
  ];

  const columns: ColumnDef<HrEmployeeListItem>[] = [
    {
      id: 'name',
      header: t('weldhr.employees.table.name'),
      width: HR_COL.main,
      render: (emp) => (
        <span className="flex min-w-0 items-center gap-2">
          <EmployeeAvatar name={emp.displayName} src={emp.avatarUrl} userId={emp.userId} className="h-6 w-6 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block min-w-0 truncate font-medium">{emp.displayName}</span>
            {/* Under the name, so it always has the whole column. In a narrow list (phone) the job title,
                status and start date stack here too. */}
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {emp.jobTitle && <span className="min-w-0 truncate @min-[896px]:hidden">{emp.jobTitle}</span>}
              <span className="@min-[512px]:hidden">
                <StatusBadge group="employee" status={emp.status} />
              </span>
              {emp.startDate && <span className="tabular-nums text-foreground @min-[512px]:hidden">{formatDate(emp.startDate)}</span>}
              {!emp.userId && (
                <span
                  className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                  title={t('weldhr.employees.table.notLinkedHint')}
                >
                  {t('weldhr.employees.table.notLinked')}
                </span>
              )}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: 'jobTitle',
      header: t('weldhr.employees.table.jobTitle'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[160px]'),
      render: (emp) => <span className="block truncate text-muted-foreground">{emp.jobTitle ?? '—'}</span>,
    },
    {
      id: 'department',
      header: t('weldhr.employees.table.department'),
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[140px]'),
      render: (emp) => <span className="block truncate text-muted-foreground">{emp.departmentName ?? '—'}</span>,
    },
    {
      id: 'manager',
      header: t('weldhr.employees.table.manager'),
      width: cn(HR_COL.fixed, HR_COL.hideXl, 'w-[140px]'),
      render: (emp) => <span className="block truncate text-muted-foreground">{emp.managerName ?? '—'}</span>,
    },
    {
      id: 'status',
      header: t('weldhr.employees.table.status'),
      width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[110px]'),
      render: (emp) => <StatusBadge group="employee" status={emp.status} />,
    },
    {
      id: 'startDate',
      header: t('weldhr.employees.table.startDate'),
      width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[110px]'),
      render: (emp) => <span className={cn('block truncate tabular-nums', !emp.startDate && 'text-muted-foreground')}>{formatDate(emp.startDate)}</span>,
    },
    ...custom.columns,
  ];

  const createButton = canCreate ? { label: t('weldhr.employees.newEmployee'), onClick: () => setCreating(true) } : undefined;

  return (
    <>
      <HrListContainer>
        <div style={{ '--custom-columns': custom.columns.length } as CSSProperties}>
        <PanelEntityList<HrEmployeeListItem>
          listClassName={custom.columns.length > 0 ? CUSTOM_COLUMNS_CLASS : undefined}
          items={rows}
          isLoading={isLoading && rows.length === 0}
          error={error as Error | null}
          columns={columns}
          groups={groups}
          onRowClick={(emp) => openPanel({ type: HR_EMPLOYEE_PANEL_TYPE, id: emp.id })}
          objectPanel={{ type: HR_EMPLOYEE_PANEL_TYPE }}
          filters={filterConfigs}
          activeFilters={filters}
          onFiltersChange={setFilters}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder={t('weldhr.employees.searchPlaceholder')}
          createButton={createButton}
          actionButtons={
            <>
              <EmployeeColumnsMenu custom={custom} />
              <ExportEmployeesButton query={query} fields={custom.fields} />
            </>
          }
          hasMore={hasMore}
          isLoadingMore={isFetching}
          onLoadMore={() => setCursor(data?.pagination?.cursor ?? undefined)}
          emptyState={{
            icon: emptyIcon(Users),
            title: t('weldhr.employees.empty.title'),
            description: t('weldhr.employees.empty.description'),
            action: createButton,
          }}
        />
        </div>
      </HrListContainer>

      {creating && <CreateEmployeeDialog onClose={() => setCreating(false)} />}
    </>
  );
}
