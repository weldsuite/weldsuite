/** WeldHR Payroll — Pay runs: every run grouped by status, newest period first. */

import { useState } from 'react';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { Banknote } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useTranslations } from '@weldsuite/i18n/client';
import { cn } from '@/lib/utils';
import { usePermissions } from '@weldsuite/permissions/react';
import type { HrPayRun } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { PanelEntityList, type ColumnDef, type GroupConfig } from '@/components/panel-entity-list';
import { useHrPayRuns, useHrPayrollEmployers } from '@/hooks/queries/use-weldhr-payroll-queries';
import { HR_COL, HrListContainer, emptyIcon, useHrBreadcrumbs } from '../../components/page-kit';
import { formatDate } from '../../components/shared';
import { IssueCountBadges, PayrollGate, RunStatusBadge } from '../components/payroll-ui';
import { StartRunDialog } from '../components/start-run-dialog';
import { formatCents, periodRange, yearOptions } from '../lib/format';
import { HrListSkeleton } from '../../skeletons';

const ALL = '__all';

export default function WeldHrPayrollRunsPage() {
  return (
    <PayrollGate skeleton={<HrListSkeleton />}>
      <RunsList />
    </PayrollGate>
  );
}

function RunsList() {
  const t = useTranslations();
  useHrBreadcrumbs({ label: t('weldhr.payroll.title'), href: '/weldhr/payroll' }, { label: t('weldhr.payroll.runs.title') });
  const { can } = usePermissions();
  const navigate = useRowNavigate();

  const [employerId, setEmployerId] = useState<string>(ALL);
  const [year, setYear] = useState<string>(ALL);
  const [creating, setCreating] = useState(false);

  const { data: employers } = useHrPayrollEmployers();
  const { data: runs, isLoading, error } = useHrPayRuns({
    employerId: employerId === ALL ? undefined : employerId,
    year: year === ALL ? undefined : Number(year),
  });

  const groups: GroupConfig<HrPayRun>[] = (['draft', 'calculated', 'approved', 'paid', 'cancelled'] as const).map((status, index) => ({
    id: status,
    label: t(`weldhr.payroll.runs.groups.${status}`),
    sortOrder: index + 1,
    filter: (run: HrPayRun) => run.status === status,
  }));

  const columns: ColumnDef<HrPayRun>[] = [
    {
      id: 'period',
      header: t('weldhr.payroll.common.period'),
      width: HR_COL.main,
      render: (run) => (
        <div className="min-w-0">
          <span className="block font-medium tabular-nums @min-[896px]:truncate">
            {periodRange(run.periodStart, run.periodEnd)}
            {run.kind !== 'regular' && <span className="ml-2 text-xs font-normal text-muted-foreground">{t(`weldhr.payroll.runKind.${run.kind}`)}</span>}
          </span>
          {/* What the hidden columns would show, once the list is too narrow for them. */}
          <p className="truncate text-xs text-muted-foreground @min-[896px]:hidden">
            {run.employerName} · {formatDate(run.payDate)}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 @min-[512px]:hidden">
            <span className="font-medium tabular-nums">{formatCents(run.totals?.netCents, run.currency)}</span>
            <RunStatusBadge status={run.status} />
          </div>
          <div className="mt-1.5 empty:hidden @min-[672px]:hidden">
            <IssueCountBadges issues={run.issues} />
          </div>
        </div>
      ),
    },
    {
      id: 'employer',
      header: t('weldhr.payroll.common.employer'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[150px]'),
      render: (run) => <span className="block truncate text-muted-foreground">{run.employerName}</span>,
    },
    {
      id: 'payDate',
      header: t('weldhr.payroll.common.payDate'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[110px]'),
      render: (run) => <span className="tabular-nums">{formatDate(run.payDate)}</span>,
    },
    {
      id: 'employees',
      header: t('weldhr.payroll.common.employees'),
      width: cn(HR_COL.fixed, HR_COL.hideXl, 'w-[90px]'),
      render: (run) => <span className="tabular-nums">{run.employeeCount}</span>,
    },
    {
      id: 'net',
      header: t('weldhr.payroll.common.net'),
      width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[120px]'),
      render: (run) => <span className="font-medium tabular-nums">{formatCents(run.totals?.netCents, run.currency)}</span>,
    },
    {
      id: 'issues',
      header: t('weldhr.payroll.runs.table.issues'),
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[90px]'),
      render: (run) => <IssueCountBadges issues={run.issues} />,
    },
    {
      id: 'status',
      header: t('weldhr.payroll.common.status'),
      width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[110px]'),
      render: (run) => <RunStatusBadge status={run.status} />,
    },
  ];

  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={employerId} onValueChange={setEmployerId}>
        <SelectTrigger size="sm" className="w-[180px]" aria-label={t('weldhr.payroll.common.employer')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('weldhr.payroll.common.allEmployers')}</SelectItem>
          {(employers ?? []).map((employer) => (
            <SelectItem key={employer.id} value={employer.id}>
              {employer.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={year} onValueChange={setYear}>
        <SelectTrigger size="sm" className="w-[120px]" aria-label={t('weldhr.payroll.common.year')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('weldhr.payroll.common.allYears')}</SelectItem>
          {yearOptions().map((option) => (
            <SelectItem key={option} value={String(option)}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <>
      <HrListContainer>
        <PanelEntityList<HrPayRun>
          items={runs ?? []}
          isLoading={isLoading}
          error={error}
          columns={columns}
          groups={groups}
          filters={[]}
          leftActionButtons={filters}
          searchFields={['employerName']}
          onRowClick={(run) => void navigate({ to: '/weldhr/payroll/runs/$runId', params: { runId: run.id } })}
          createButton={can('payroll:prepare') ? { label: t('weldhr.payroll.runs.newRun'), onClick: () => setCreating(true) } : undefined}
          emptyState={{
            icon: emptyIcon(Banknote),
            title: t('weldhr.payroll.runs.empty.title'),
            description: t('weldhr.payroll.runs.empty.description'),
          }}
        />
      </HrListContainer>
      {creating && <StartRunDialog onClose={() => setCreating(false)} />}
    </>
  );
}
