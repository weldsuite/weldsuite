/**
 * WeldHR payroll employers: the legal entities that pay salaries (tax numbers,
 * salary account, WeldBooks link). Lives on Settings → Entities, next to the
 * WeldBooks entities. Needs payroll:manage.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Landmark, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrPayrollEmployer } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { useDeleteHrPayrollEmployer, useHrPayrollEmployers, useUpdateHrPayrollEmployer } from '@/hooks/queries/use-weldhr-payroll-queries';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { errorMessage } from '../../components/shared';
import { EmployerBankDialog } from './employer-bank-dialog';
import { EmployerDialog } from './employer-dialog';
import { IssueList } from './payroll-ui';

export function PayrollEmployersSection() {
  const t = useTranslations();
  const { data: employers, isLoading, error } = useHrPayrollEmployers();

  const [employerDialog, setEmployerDialog] = useState<{ employer?: HrPayrollEmployer } | null>(null);
  const [bankFor, setBankFor] = useState<HrPayrollEmployer | null>(null);
  const [deleteEmployer, setDeleteEmployer] = useState<HrPayrollEmployer | null>(null);

  const updateEmployer = useUpdateHrPayrollEmployer();
  const removeEmployer = useDeleteHrPayrollEmployer();

  if (isLoading) return <PageLoader fullScreen={false} />;

  const employerList = employers ?? [];

  async function toggleActive(employer: HrPayrollEmployer) {
    try {
      await updateEmployer.mutateAsync({ id: employer.id, isActive: !employer.isActive });
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.payroll.settings.employers.saveFailed')));
    }
  }

  const columns: ListTableColumn<HrPayrollEmployer>[] = [
    {
      id: 'name',
      header: t('weldhr.payroll.settings.employers.title'),
      width: 'min-w-[220px] flex-1',
      cell: (employer) => (
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="truncate">{employer.name}</span>
            <Badge variant="outline">{t(`weldhr.payroll.country.${employer.country}`)}</Badge>
            {!employer.isActive && <Badge variant="secondary">{t('weldhr.payroll.settings.employers.inactive')}</Badge>}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {employer.legalName} · {t('weldhr.payroll.settings.employers.employeeCount', { count: employer.employeeCount })}
          </p>
          {employer.issues.length > 0 && (
            <div className="mt-2 space-y-1">
              <p className="text-xs font-medium">{t('weldhr.payroll.settings.employers.issues')}</p>
              <IssueList issues={employer.issues} currency={employer.currency} />
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'entity',
      header: t('weldhr.payroll.settings.employers.accountingEntity'),
      width: 'w-[180px]',
      cell: (employer) => (
        <span className="truncate text-sm">
          {employer.accountingEntityName ?? t('weldhr.payroll.settings.employers.notLinked')}
        </span>
      ),
    },
    {
      id: 'salaryAccount',
      header: t('weldhr.payroll.settings.employers.salaryAccount'),
      width: 'w-[220px]',
      cell: (employer) => (
        <span className="truncate text-sm">
          {salaryAccountText(employer, t('weldhr.payroll.settings.employers.noBank'))}
        </span>
      ),
    },
  ];

  const actions: ListTableAction<HrPayrollEmployer>[] = [
    { id: 'edit', label: t('weldhr.common.edit'), icon: Pencil, onClick: (employer) => setEmployerDialog({ employer }) },
    { id: 'bank', label: t('weldhr.payroll.settings.employers.salaryAccount'), icon: Landmark, onClick: (employer) => setBankFor(employer) },
    {
      id: 'deactivate',
      label: t('weldhr.payroll.settings.employers.deactivate'),
      icon: Power,
      hidden: (employer) => !employer.isActive,
      onClick: (employer) => void toggleActive(employer),
    },
    {
      id: 'activate',
      label: t('weldhr.payroll.settings.employers.activate'),
      icon: Power,
      hidden: (employer) => employer.isActive,
      onClick: (employer) => void toggleActive(employer),
    },
    {
      id: 'delete',
      label: t('weldhr.common.delete'),
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      onClick: (employer) => setDeleteEmployer(employer),
    },
  ];

  return (
    <>
      <ErrorBanner error={error ? errorMessage(error, t('weldhr.payroll.settings.loadFailed')) : null} />

      <SectionCard
        title={t('weldhr.payroll.settings.employers.title')}
        action={
          <Button size="sm" onClick={() => setEmployerDialog({})}>
            <Plus />
            {t('weldhr.payroll.settings.employers.add')}
          </Button>
        }
      >
        <ListTable
          columns={columns}
          data={employerList}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(employer) => employer.id}
          rowLabel={(employer) => employer.name}
          onRowClick={(employer) => setEmployerDialog({ employer })}
          actions={actions}
          emptyMessage={<span className="text-sm">{t('weldhr.payroll.settings.employers.empty')}</span>}
          headerWhenEmpty
        />
      </SectionCard>

      {employerDialog && <EmployerDialog employer={employerDialog.employer} onClose={() => setEmployerDialog(null)} />}
      {bankFor && <EmployerBankDialog employer={bankFor} onClose={() => setBankFor(null)} />}

      <ConfirmDialog
        open={Boolean(deleteEmployer)}
        onOpenChange={(open) => !open && setDeleteEmployer(null)}
        title={t('weldhr.payroll.settings.employers.deleteTitle')}
        description={t('weldhr.payroll.settings.employers.deleteDescription', { name: deleteEmployer?.name ?? '' })}
        variant="destructive"
        confirmLabel={t('weldhr.common.delete')}
        cancelLabel={t('weldhr.common.cancel')}
        onConfirm={async () => {
          if (!deleteEmployer) return;
          try {
            await removeEmployer.mutateAsync(deleteEmployer.id);
            setDeleteEmployer(null);
          } catch (err) {
            toast.error(errorMessage(err, t('weldhr.payroll.settings.employers.deleteFailed')));
          }
        }}
      />
    </>
  );
}

/** The masked salary account (IBAN for NL, account number for US) and its holder. */
function salaryAccountText(employer: HrPayrollEmployer, noBank: string): string {
  const bank = employer.bank;
  if (!bank) return noBank;
  const account = (employer.country === 'NL' ? bank.ibanMasked : bank.accountNumberMasked) ?? '—';
  return bank.accountHolder ? `${account} · ${bank.accountHolder}` : account;
}
