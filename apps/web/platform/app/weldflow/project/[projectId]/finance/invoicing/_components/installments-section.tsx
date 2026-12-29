import { useState } from 'react';
import { CalendarClock, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useInvoiceInstallment, useProjectInstallments, useRemoveInstallment } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import type { Installment, InstallmentSchedule } from '@/lib/api/domains/weldbooks-time-billing';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { formatExactMoney } from '../../_lib/finance';
import { intlLocaleOf, shortDate } from '@/app/weldflow/project/[projectId]/gantt/dependencies/_lib/format';
import { coverage, shownStatus } from '../_lib/installments';
import { InstallmentDialog } from './installment-dialog';
import { ProjectPriceForm } from './project-price-form';

/** Money, dates and numbers as the rest of Finance shows them: in the person's language. */
function useInstallmentFormat() {
  const intlLocale = intlLocaleOf(useI18n().language);
  return {
    formatMoney: (value: number | string | null, currency: string) => formatExactMoney(value, currency, intlLocale),
    formatDate: (value: string) => shortDate(value, intlLocale),
    formatNumber: (value: number | string) => new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(Number(value)),
  };
}

const TONES: Record<ReturnType<typeof shownStatus>, SoftTone> = {
  planned: 'neutral',
  due: 'warning',
  draft: 'neutral',
  invoiced: 'success',
};

/** What the installments add up to next to the price: what is left, or how much they are over it. */
function Coverage({ schedule }: Readonly<{ schedule: InstallmentSchedule }>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments;
  const { formatMoney } = useInstallmentFormat();
  const { scheduled, left } = coverage(schedule);
  if (left === null || schedule.installments.length === 0) return null;
  const money = (value: number | string | null) => formatMoney(value, schedule.currency);
  return (
    <p className="text-sm text-muted-foreground">
      {copy.scheduled.replace('{scheduled}', money(scheduled)).replace('{price}', money(schedule.price))}{' '}
      {left > 0 ? copy.left.replace('{amount}', money(left)) : null}
      {left < 0 ? <span className="text-destructive">{copy.over.replace('{amount}', money(-left))}</span> : null}
    </p>
  );
}

interface RowProps {
  row: Installment;
  currency: string;
  onEdit: (row: Installment) => void;
  onRemove: (row: Installment) => void;
  onInvoice: (row: Installment) => void;
  /** The invoice of some installment is being made. */
  busy: boolean;
  /** The one being made is this one's. */
  invoicing: boolean;
}

/** The invoice of an installment, or what can still be done with it. */
function RowActions({ row, onEdit, onRemove, onInvoice, busy, invoicing }: Readonly<Omit<RowProps, 'currency'>>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments;
  const permissions = usePermissionsMaybe();
  const can = (permission: string) => permissions?.can(permission) ?? false;

  if (row.status === 'invoiced') {
    if (!row.invoice) return null;
    const { id, invoiceNumber } = row.invoice;
    const isDraft = shownStatus(row) === 'draft' || !invoiceNumber;
    return (
      <Button asChild variant="link" size="sm">
        <Link href={`/weldbooks/invoices/${encodeURIComponent(id)}`}>
          {isDraft ? copy.openDraft : copy.openInvoice.replace('{number}', invoiceNumber)}
        </Link>
      </Button>
    );
  }

  const canEdit = can('invoices:update');
  const canRemove = can('invoices:delete');
  return (
    <>
      {can('invoices:create') ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onInvoice(row)}>
          {invoicing ? copy.invoicing : copy.invoiceNow}
        </Button>
      ) : null}
      {canEdit || canRemove ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={copy.more.replace('{name}', row.name)}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit ? (
              <DropdownMenuItem onSelect={() => onEdit(row)}>
                <Pencil className="size-4" />
                {copy.edit}
              </DropdownMenuItem>
            ) : null}
            {canRemove ? (
              <DropdownMenuItem variant="destructive" onSelect={() => onRemove(row)}>
                <Trash2 className="size-4" />
                {copy.remove}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}

function InstallmentRow({ row, currency, ...actions }: Readonly<RowProps>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments;
  const { formatMoney, formatDate, formatNumber } = useInstallmentFormat();
  const status = shownStatus(row);
  let due = copy.milestoneGone;
  if (row.dueOn) due = formatDate(row.dueOn);
  else if (row.milestone) due = copy.whenMilestone.replace('{name}', row.milestone.name);

  return (
    <TableRow>
      <TableHead scope="row" className="h-auto min-w-40 whitespace-normal py-3 font-medium text-foreground">
        {row.name}
        {row.status !== 'invoiced' && row.blockedReason ? (
          <p className="mt-1 text-xs font-normal text-destructive">{copy.blocked[row.blockedReason]}</p>
        ) : null}
      </TableHead>
      <TableCell className="min-w-32 whitespace-normal">{due}</TableCell>
      <TableCell className="text-right tabular-nums">
        {row.total === null ? <span className="text-muted-foreground">{copy.noAmount}</span> : formatMoney(row.total, currency)}
        {row.percentage ? (
          <p className="text-xs text-muted-foreground">{copy.percentOfPrice.replace('{percentage}', formatNumber(row.percentage))}</p>
        ) : null}
      </TableCell>
      <TableCell>
        <SoftBadge tone={TONES[status]}>{copy.status[status]}</SoftBadge>
      </TableCell>
      <TableCell>
        <div className="flex items-center justify-end gap-1">
          <RowActions row={row} {...actions} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * The price of the project and the installments that invoice it. A due one
 * becomes a draft invoice by itself (`books-sales/src/installments.rs`);
 * "Create invoice" makes that draft now.
 */
export function InstallmentsSection({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments;
  const permissions = usePermissionsMaybe();
  const { formatMoney } = useInstallmentFormat();
  const query = useProjectInstallments(projectId);
  const invoice = useInvoiceInstallment(projectId);
  const remove = useRemoveInstallment(projectId);
  const [editing, setEditing] = useState<{ open: boolean; row: Installment | null }>({ open: false, row: null });
  const [removing, setRemoving] = useState<Installment | null>(null);
  const schedule = query.data;
  const canAdd = permissions?.can('invoices:create') ?? false;
  const canSetPrice = permissions?.can('invoices:update') ?? false;

  const addButton = canAdd ? (
    <Button variant="outline" size="sm" onClick={() => setEditing({ open: true, row: null })}>
      <Plus className="size-4" />
      {copy.add}
    </Button>
  ) : null;

  const makeInvoice = (row: Installment) =>
    invoice.mutate(row.id, {
      onSuccess: () => toast.success(copy.invoiceCreated),
      onError: () => toast.error(copy.invoiceFailed),
    });

  const confirmRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      toast.success(copy.removed);
    } catch {
      toast.error(copy.removeFailed);
    }
    setRemoving(null);
  };

  let content;
  if (query.isPending) {
    content = <InlineSpinner />;
  } else if (!schedule) {
    content = <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  } else {
    content = (
      <div className="flex flex-col gap-4">
        {canSetPrice ? (
          <ProjectPriceForm projectId={projectId} price={schedule.price} currency={schedule.currency} />
        ) : null}
        {!canSetPrice && schedule.price ? (
          <p className="text-sm">
            {copy.price.replace('{currency}', schedule.currency)}: {formatMoney(schedule.price, schedule.currency)}
          </p>
        ) : null}
        <Coverage schedule={schedule} />
        {schedule.installments.length === 0 ? (
          <EmptyState icon={CalendarClock} title={copy.empty} description={copy.emptyDescription} action={addButton} />
        ) : (
          <Table aria-label={copy.title}>
            <TableHeader>
              <TableRow>
                <TableHead>{copy.columns.name}</TableHead>
                <TableHead>{copy.columns.due}</TableHead>
                <TableHead className="text-right">{copy.columns.amount}</TableHead>
                <TableHead>{copy.columns.status}</TableHead>
                <TableHead>
                  <span className="sr-only">{copy.columns.actions}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schedule.installments.map((row) => (
                <InstallmentRow
                  key={row.id}
                  row={row}
                  currency={schedule.currency}
                  busy={invoice.isPending}
                  invoicing={invoice.isPending && invoice.variables === row.id}
                  onEdit={(picked) => setEditing({ open: true, row: picked })}
                  onRemove={setRemoving}
                  onInvoice={makeInvoice}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    );
  }

  return (
    <SectionCard
      title={copy.title}
      description={copy.description}
      action={schedule && schedule.installments.length > 0 ? addButton : null}
    >
      {content}
      {schedule ? (
        <InstallmentDialog
          projectId={projectId}
          currency={schedule.currency}
          hasPrice={schedule.price !== null}
          open={editing.open}
          installment={editing.row}
          onClose={() => setEditing((current) => ({ ...current, open: false }))}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => (next ? undefined : setRemoving(null))}
        title={copy.removeTitle}
        description={copy.removeDescription.replace('{name}', removing?.name ?? '')}
        confirmLabel={copy.remove}
        variant="destructive"
        onConfirm={confirmRemove}
      />
    </SectionCard>
  );
}
