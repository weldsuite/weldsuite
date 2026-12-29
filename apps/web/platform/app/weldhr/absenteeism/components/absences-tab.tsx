/**
 * Absenteeism → Ongoing / Completed: everyone's sick reports, for HR. Report
 * sick for an employee, report them recovered, correct or remove a report.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { HeartPulse, Repeat } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { HrAbsence, HrAbsenceStatus } from '@weldsuite/app-api-client/domains/weldhr';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PanelEntityList, type ActiveFilter, type ColumnDef, type FilterConfig } from '@/components/panel-entity-list';
import { useDeleteHrAbsence, useHrDepartments, useInfiniteHrAbsences } from '@/hooks/queries/use-weldhr-queries';
import { useEmployeeFilterOptions } from '../../components/filter-options';
import { cn } from '@/lib/utils';
import { HR_COL, HrListContainer, emptyIcon } from '../../components/page-kit';
import { DayCount, errorMessage, formatDate } from '../../components/shared';
import { AbsenceDialog } from './absence-dialog';
import { RecoverDialog } from './recover-dialog';
import { formatDays } from './shared';

const PAGE_SIZE = 50;

export function AbsencesTab({ status }: Readonly<{ status: HrAbsenceStatus }>) {
  const t = useTranslations();
  const { can } = usePermissions();
  const canCreate = can('absences:create');
  const canUpdate = can('absences:update');
  const canDelete = can('absences:delete');
  // The filters list people and departments, which is employee data of its own.
  const canPickEmployees = can('employees:read');

  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [dialogState, setDialogState] = useState<'create' | HrAbsence | null>(null);
  const [recoverTarget, setRecoverTarget] = useState<HrAbsence | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HrAbsence | null>(null);

  const employeeOptions = useEmployeeFilterOptions({ enabled: canPickEmployees });
  const { data: departments } = useHrDepartments({ enabled: canPickEmployees });

  const filterValue = (field: string) => activeFilters.find((f) => f.field === field)?.value || undefined;
  const { data, isLoading, isFetchingNextPage, hasNextPage, fetchNextPage, error } = useInfiniteHrAbsences({
    status,
    employeeId: filterValue('employeeId'),
    departmentId: filterValue('departmentId'),
    limit: PAGE_SIZE,
  });
  const deleteAbsence = useDeleteHrAbsence();

  const filterConfigs: FilterConfig[] = canPickEmployees
    ? [
        {
          field: 'employeeId',
          label: t('weldhr.absenteeism.list.filters.employee'),
          ...employeeOptions,
        },
        {
          field: 'departmentId',
          label: t('weldhr.absenteeism.list.filters.department'),
          options: (departments ?? []).map((d) => ({ value: d.id, label: d.name })),
        },
      ]
    : [];

  const recoverable = status === 'ongoing' && canUpdate;

  function recoverCell(r: HrAbsence) {
    if (r.endDate !== null) {
      // Recovered, but the last sick day (today or later) has not passed yet (TASK-1471).
      return (
        <span className="block truncate text-xs text-muted-foreground">
          {t('weldhr.absenteeism.recoveredMovesAfter', { date: formatDate(r.endDate) })}
        </span>
      );
    }
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-xs"
        onClick={(e) => {
          e.stopPropagation();
          setRecoverTarget(r);
        }}
      >
        {t('weldhr.absenteeism.reportRecovered')}
      </Button>
    );
  }

  const columns: ColumnDef<HrAbsence>[] = [
    {
      id: 'employee',
      header: t('weldhr.absenteeism.table.employee'),
      // With room for the note, fixed widths up to it, so the columns sit in the same place on
      // both tabs (Ongoing has an extra column on the right); the note takes what is left.
      width: 'min-w-[140px] flex-1 @min-[1152px]:w-[200px] @min-[1152px]:flex-none',
      render: (r) => (
        <div className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium" title={r.departmentName ?? undefined}>
              {r.employeeName}
            </span>
            {r.relapse && (
              <span className="shrink-0" title={`${t('weldhr.absenteeism.relapse')}: ${t('weldhr.absenteeism.relapseHelp')}`}>
                <Repeat className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden />
                <span className="sr-only">{t('weldhr.absenteeism.relapse')}</span>
              </span>
            )}
          </span>
          {/* What the hidden columns would show, once the list is too narrow for them. */}
          <span className="block truncate text-xs tabular-nums text-muted-foreground @min-[896px]:hidden">
            {formatDate(r.startDate)} – {r.endDate ? formatDate(r.endDate) : t('weldhr.absenteeism.stillAbsent')}
          </span>
          {r.note && (
            <span className="block truncate text-xs text-muted-foreground @min-[1152px]:hidden" title={r.note}>
              {r.note}
            </span>
          )}
          {recoverable && <div className="mt-1.5 @min-[512px]:hidden">{recoverCell(r)}</div>}
        </div>
      ),
    },
    {
      id: 'firstSickDay',
      header: t('weldhr.absenteeism.table.firstSickDay'),
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[160px]'),
      render: (r) => (
        <span className="block truncate tabular-nums">
          {formatDate(r.startDate)}
          {r.firstDay === 'half' && <span className="text-muted-foreground"> · {t('weldhr.absenteeism.halfFirstDay')}</span>}
        </span>
      ),
    },
    {
      id: 'lastSickDay',
      header: t('weldhr.absenteeism.table.lastSickDay'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[110px]'),
      render: (r) =>
        r.endDate ? <span className="tabular-nums">{formatDate(r.endDate)}</span> : <span className="text-muted-foreground">{t('weldhr.absenteeism.stillAbsent')}</span>,
    },
    {
      id: 'days',
      header: t('weldhr.absenteeism.table.days'),
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[72px]'),
      render: (r) => <DayCount days={r.days} startDate={r.startDate} endDate={r.endDate} format={formatDays} />,
    },
    {
      id: 'note',
      header: t('weldhr.absenteeism.table.note'),
      width: cn(HR_COL.hideXl, 'min-w-24 flex-1'),
      render: (r) => (
        <span className="block truncate text-muted-foreground" title={r.note ?? undefined}>
          {r.note ?? '—'}
        </span>
      ),
    },
    {
      id: 'reportedBy',
      header: t('weldhr.absenteeism.table.reportedBy'),
      width: cn(HR_COL.fixed, HR_COL.hideXl, 'w-[140px]'),
      render: (r) => (
        // A self-report names the employee, not the word "Employee" (which read like a person).
        <span className="block truncate text-muted-foreground">{r.reportedBySelf ? r.employeeName : (r.reportedByName ?? '—')}</span>
      ),
    },
    ...(recoverable
      ? [
          {
            id: 'recover',
            header: '',
            width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[160px]'),
            render: recoverCell,
          },
        ]
      : []),
  ];

  const empty = status === 'ongoing' ? 'emptyOngoing' : 'emptyCompleted';

  return (
    <>
      <HrListContainer>
        <PanelEntityList<HrAbsence>
          items={data?.pages.flatMap((page) => page.data) ?? []}
          isLoading={isLoading}
          error={error}
          columns={columns}
          filters={filterConfigs}
          activeFilters={activeFilters}
          onFiltersChange={setActiveFilters}
          searchFields={['employeeName', 'note', 'reportedByName', 'departmentName']}
          searchPlaceholder={t('weldhr.absenteeism.list.searchPlaceholder')}
          onEdit={canUpdate ? (r) => setDialogState(r) : undefined}
          onDelete={canDelete ? (r) => setDeleteTarget(r) : undefined}
          hasMore={hasNextPage}
          isLoadingMore={isFetchingNextPage}
          onLoadMore={() => void fetchNextPage()}
          createButton={canCreate ? { label: t('weldhr.absenteeism.reportSick'), onClick: () => setDialogState('create') } : undefined}
          emptyState={{
            icon: emptyIcon(HeartPulse),
            title: t(`weldhr.absenteeism.list.${empty}.title`),
            description: t(`weldhr.absenteeism.list.${empty}.description`),
          }}
        />
      </HrListContainer>

      {dialogState && (
        <AbsenceDialog
          mode={dialogState === 'create' ? { kind: 'create' } : { kind: 'edit', absence: dialogState }}
          onClose={() => setDialogState(null)}
        />
      )}

      {recoverTarget && (
        <RecoverDialog absence={recoverTarget} employeeName={recoverTarget.employeeName} onClose={() => setRecoverTarget(null)} />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('weldhr.absenteeism.deleteConfirmTitle')}
        description={t('weldhr.absenteeism.deleteConfirmDescription')}
        variant="destructive"
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await deleteAbsence.mutateAsync(deleteTarget.id);
            setDeleteTarget(null);
          } catch (err) {
            toast.error(errorMessage(err, t('weldhr.absenteeism.deleteFailed')));
          }
        }}
      />
    </>
  );
}
