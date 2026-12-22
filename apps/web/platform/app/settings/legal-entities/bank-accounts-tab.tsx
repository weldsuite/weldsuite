import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { LegalEntity, LegalEntityBankAccount } from '@weldsuite/app-api-client/schemas/legal-entities';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorBanner, ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { BankAccountForm, RevealAccountNumber } from '@/components/legal-entity/bank-account-form';
import { useDeleteBankAccount, useLegalEntityBankAccounts } from '@/hooks/queries/use-legal-entities-queries';
import { useI18n } from '@/lib/i18n/provider';

interface BankAccountsTabProps {
  entity: LegalEntity;
  canEdit: boolean;
}

export function BankAccountsTab({ entity, canEdit }: Readonly<BankAccountsTabProps>) {
  const { t } = useI18n();
  const tb = t.settings.legalEntities.bankAccounts;
  const { data, isLoading, error, refetch } = useLegalEntityBankAccounts(entity.id);
  const remove = useDeleteBankAccount(entity.id);
  const [editing, setEditing] = useState<LegalEntityBankAccount | 'new' | null>(null);
  const [deleting, setDeleting] = useState<LegalEntityBankAccount | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(tb.deleted);
      setDeleting(null);
      setDeleteError(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : tb.failed);
    }
  }

  const columns: ListTableColumn<LegalEntityBankAccount>[] = [
    {
      id: 'name',
      header: tb.name,
      width: 'min-w-[180px] flex-1',
      cell: (account) => (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{account.name}</span>
          {account.isDefault && <SoftBadge tone="success">{tb.defaultBadge}</SoftBadge>}
          {account.inWeldbooks && <Badge variant="outline">{tb.inWeldbooks}</Badge>}
          {!account.isActive && <SoftBadge tone="neutral">{tb.inactiveBadge}</SoftBadge>}
        </div>
      ),
    },
    {
      id: 'iban',
      header: tb.iban,
      width: 'min-w-[200px] flex-1',
      cell: (account) => (
        <div className="min-w-0 space-y-1">
          {account.iban && <p className="break-all font-mono text-sm">{account.iban}</p>}
          <RevealAccountNumber entityId={entity.id} account={account} />
        </div>
      ),
    },
    {
      id: 'bank',
      header: tb.bankName,
      width: 'w-[220px]',
      cell: (account) => (
        <span className="truncate text-xs text-muted-foreground">
          {[account.bankName, account.bic, account.routingNumber, account.currency].filter(Boolean).join(' · ')}
        </span>
      ),
    },
  ];

  const actions: ListTableAction<LegalEntityBankAccount>[] = [
    { id: 'edit', label: tb.editTitle, icon: Pencil, onClick: (account) => setEditing(account) },
    {
      id: 'delete',
      label: t.settings.legalEntities.detail.delete,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      onClick: (account) => {
        setDeleteError(null);
        setDeleting(account);
      },
    },
  ];

  let body: ReactNode;
  if (isLoading) {
    body = <PageLoader fullScreen={false} className="min-h-[120px] pb-0" />;
  } else if (error) {
    body = <ErrorState message={tb.loadFailed} onRetry={() => refetch()} />;
  } else {
    body = (
      <ListTable
        columns={columns}
        data={data ?? []}
        className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        rowKey={(account) => account.id}
        rowLabel={(account) => account.name}
        onRowClick={canEdit ? (account) => setEditing(account) : undefined}
        actions={canEdit ? actions : undefined}
        emptyMessage={<span className="text-sm">{tb.empty}</span>}
        headerWhenEmpty
      />
    );
  }

  return (
    <SectionCard
      title={tb.title}
      description={tb.description}
      action={
        canEdit ? (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus />
            {tb.add}
          </Button>
        ) : undefined
      }
    >
      {body}
      <BankAccountForm
        entityId={entity.id}
        account={editing === 'new' ? null : editing}
        defaultCurrency={entity.baseCurrency}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={tb.deleteTitle}
        description={
          <>
            {tb.deleteDescription}
            {deleteError && <ErrorBanner error={deleteError} className="mt-3" />}
          </>
        }
        confirmLabel={t.settings.legalEntities.detail.delete}
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </SectionCard>
  );
}
