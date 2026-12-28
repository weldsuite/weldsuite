/** WeldHR Payroll — Employees: who is ready for the next run, and what is still missing. */

import { useState } from 'react';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { UserRoundCheck } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrPayrollEmployeeListItem } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { PanelEntityList, type ColumnDef, type GroupConfig } from '@/components/panel-entity-list';
import { useHrPayrollEmployees, useHrPayrollEmployers } from '@/hooks/queries/use-weldhr-payroll-queries';
import { cn } from '@/lib/utils';
import { HR_COL, HrListContainer, emptyIcon, useHrBreadcrumbs } from '../../components/page-kit';
import { EmployeeAvatar } from '../../components/shared';
import { PayrollGate, ReadinessBadge } from '../components/payroll-ui';
import { formatDecimal } from '../lib/format';
import { usePayrollLabels } from '../lib/use-payroll-labels';
import { HrListSkeleton } from '../../skeletons';

const ALL = '__all';

/** `PanelEntityList` rows need an `id`; the list item is keyed by employee. */
type Row = HrPayrollEmployeeListItem & { id: string };

export default function WeldHrPayrollEmployeesPage() {
  return (
    <PayrollGate skeleton={<HrListSkeleton />}>
      <PayrollEmployees />
    </PayrollGate>
  );
}

function PayrollEmployees() {
  const t = useTranslations();
  const labels = usePayrollLabels();
  useHrBreadcrumbs({ label: t('weldhr.payroll.title'), href: '/weldhr/payroll' }, { label: t('weldhr.payroll.employees.title') });
  const navigate = useRowNavigate();

  const [employerId, setEmployerId] = useState<string>(ALL);
  const { data: employers } = useHrPayrollEmployers();
  const { data, isLoading, error } = useHrPayrollEmployees({ employerId: employerId === ALL ? undefined : employerId });
  const rows: Row[] = (data ?? []).map((employee) => ({ ...employee, id: employee.employeeId }));

  const groups: GroupConfig<Row>[] = [
    { id: 'attention', label: t('weldhr.payroll.employees.groups.attention'), sortOrder: 1, filter: (row) => row.profile !== null && row.issues.length > 0 },
    { id: 'ready', label: t('weldhr.payroll.employees.groups.ready'), sortOrder: 2, filter: (row) => row.profile !== null && row.issues.length === 0 },
    { id: 'notOnPayroll', label: t('weldhr.payroll.employees.groups.notOnPayroll'), sortOrder: 3, filter: (row) => row.profile === null },
  ];

  function pay(row: Row) {
    if (!row.currentCompensation) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="tabular-nums">
        {formatDecimal(row.currentCompensation.amount, row.currentCompensation.currency)}
        <span className="text-muted-foreground"> / {t(`weldhr.payroll.period.${row.currentCompensation.period}`)}</span>
      </span>
    );
  }

  /** Ready for the next run, or how much is missing and what comes first. */
  function readiness(row: Row) {
    if (row.profile === null) return <span className="text-muted-foreground">{t('weldhr.payroll.employees.notOnPayroll')}</span>;
    const first = row.issues[0];
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" title={row.issues.map((issue) => labels.issue(issue)).join('\n')}>
        <ReadinessBadge issues={row.issues} />
        {first && <span className="min-w-0 truncate text-xs text-muted-foreground">{labels.issue(first)}</span>}
      </span>
    );
  }

  const columns: ColumnDef<Row>[] = [
    {
      id: 'employee',
      header: t('weldhr.payroll.common.employee'),
      width: HR_COL.main,
      render: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <EmployeeAvatar name={row.displayName} src={row.avatarUrl} className="h-6 w-6 shrink-0" />
          <span className="min-w-0">
            {/* The job title behind the name, not under it: rows as tall as the employee list's. */}
            <span className="block truncate">
              <span className="font-medium">{row.displayName}</span>
              {row.jobTitle && <span className="text-xs text-muted-foreground"> · {row.jobTitle}</span>}
            </span>
            {/* What the hidden columns would show, once the list is too narrow for them. */}
            {(row.employerName || row.payScheduleName) && (
              <span className="block truncate text-xs text-muted-foreground @min-[896px]:hidden">
                {[row.employerName, row.payScheduleName].filter(Boolean).join(' · ')}
              </span>
            )}
            {row.currentCompensation && <span className="block truncate text-xs @min-[672px]:hidden">{pay(row)}</span>}
            <span className="mt-1.5 block @min-[512px]:hidden">{readiness(row)}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'employer',
      header: t('weldhr.payroll.common.employer'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[150px]'),
      render: (row) => <span className="block truncate text-muted-foreground">{row.employerName ?? '—'}</span>,
    },
    {
      id: 'schedule',
      header: t('weldhr.payroll.common.schedule'),
      width: cn(HR_COL.fixed, HR_COL.hideLg, 'w-[130px]'),
      render: (row) => <span className="block truncate text-muted-foreground">{row.payScheduleName ?? '—'}</span>,
    },
    {
      id: 'pay',
      header: t('weldhr.payroll.employees.currentPay'),
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[160px]'),
      render: pay,
    },
    {
      id: 'issues',
      header: t('weldhr.payroll.employees.readiness'),
      width: cn(HR_COL.fixed, HR_COL.hideSm, 'w-[200px] @min-[1152px]:w-[320px]'),
      render: readiness,
    },
  ];

  const filter = (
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
  );

  return (
    <HrListContainer>
      <PanelEntityList<Row>
        items={rows}
        isLoading={isLoading}
        error={error}
        columns={columns}
        groups={groups}
        filters={[]}
        leftActionButtons={filter}
        searchFields={['displayName', 'employerName']}
        onRowClick={(row) => void navigate({ to: '/weldhr/employees/$employeeId', params: { employeeId: row.employeeId }, search: { tab: 'payroll' } })}
        emptyState={{
          icon: emptyIcon(UserRoundCheck),
          title: t('weldhr.payroll.employees.empty.title'),
          description: t('weldhr.payroll.employees.empty.description'),
        }}
      />
    </HrListContainer>
  );
}
