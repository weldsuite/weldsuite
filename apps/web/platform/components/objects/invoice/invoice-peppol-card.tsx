/**
 * An invoice or credit note over Peppol (edition feature `books-peppol`), in
 * the invoice panel: whether the customer receives e-invoices, what the
 * invoice still lacks, sending it, and what became of it. Shown once the
 * company itself is registered.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useInvoicePeppol, useSendInvoiceOverPeppol } from '@/hooks/queries/use-weldbooks-peppol-queries';
import type { InvoicePeppol, PeppolMessage } from '@/lib/api/domains/weldbooks-peppol';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

function toneOf(status: string): 'success' | 'danger' | 'neutral' {
  if (status === 'sent') return 'success';
  return status === 'failed' ? 'danger' : 'neutral';
}

/** What became of the last try. */
function LastMessage({ message }: Readonly<{ message: PeppolMessage }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.invoice;
  const statuses = copy.status as Readonly<Record<string, string>>;
  const reasons = t.weldbooksPeppol.reasons as Readonly<Record<string, string>>;
  const { formatDateTime } = useWeldbooksFormat();
  return (
    <div className="space-y-1" data-testid="peppol-message">
      <div className="flex flex-wrap items-center gap-2">
        <SoftBadge tone={toneOf(message.status)}>{statuses[message.status] ?? message.status}</SoftBadge>
        <span className="text-xs text-muted-foreground">
          {formatDateTime(message.completedAt ?? message.createdAt)}
        </span>
      </div>
      {message.receiverId ? (
        <p className="text-[13px] text-muted-foreground">{copy.to.replace('{id}', message.receiverId)}</p>
      ) : null}
      {message.status === 'failed' && message.error ? (
        <p className="text-[13px] text-destructive">{reasons[message.error] ?? message.error}</p>
      ) : null}
      {message.status === 'queued' ? <p className="text-[13px] text-muted-foreground">{copy.queuedHint}</p> : null}
    </div>
  );
}

/** Why it can't go, or who gets it. */
function Readiness({ data, isCreditMemo }: Readonly<{ data: InvoicePeppol; isCreditMemo: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.invoice;
  const problems = copy.problems as Readonly<Record<string, string>>;
  const { receiver } = data;
  let line: string;
  if (data.lookupFailed) line = copy.lookupFailed;
  else if (!receiver) line = copy.noId;
  else if (!receiver.registered) line = copy.notRegistered;
  else if (!(isCreditMemo ? receiver.creditNotes : receiver.invoices)) line = copy.notTaken;
  else line = copy.receives.replace('{name}', receiver.name ?? receiver.id);
  return (
    <>
      <p className="text-[13px] text-muted-foreground">{line}</p>
      {receiver?.registered && data.problems.length > 0 ? (
        <div className="text-[13px]" data-testid="peppol-problems">
          <p>{copy.problemsTitle}</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {data.problems.map((code) => (
              <li key={code}>{problems[code] ?? code}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

export function InvoicePeppolCard({ invoiceId, isCreditMemo }: Readonly<{ invoiceId: string; isCreditMemo: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.invoice;
  const reasons = t.weldbooksPeppol.reasons as Readonly<Record<string, string>>;
  const canUpdate = useCan('invoices:update');
  const query = useInvoicePeppol(invoiceId);
  const send = useSendInvoiceOverPeppol();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const data = query.data;
  const last = data?.messages.find((message) => message.direction === 'out');
  if (!data || (data.registration?.status !== 'active' && !last)) return null;
  const open = !last || last.status === 'failed';

  const confirm = () =>
    send.mutate(invoiceId, {
      onSuccess: (message) => {
        setConfirmOpen(false);
        if (message.status === 'failed') {
          const reason = message.error ?? '';
          toast.error(copy.sendFailed, { description: reasons[reason] ?? reason });
        } else toast.success(message.status === 'sent' ? copy.sent : copy.onItsWay);
      },
      onError: (error) => {
        setConfirmOpen(false);
        toast.error(copy.sendFailed, { description: error instanceof Error ? error.message : undefined });
      },
    });

  return (
    <section aria-label={copy.title} data-testid="invoice-peppol-card" className="space-y-2 rounded-lg border border-border p-3">
      <h3 className="text-sm font-semibold">{copy.title}</h3>
      {last ? <LastMessage message={last} /> : null}
      {open && data.registration?.status === 'active' ? <Readiness data={data} isCreditMemo={isCreditMemo} /> : null}
      {open && data.lookupFailed ? (
        <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
          {copy.lookAgain}
        </Button>
      ) : null}
      {data.canSend && canUpdate ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
          {last ? copy.sendAgain : copy.send}
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={copy.confirmTitle}
        description={copy.confirmDescription.replace('{name}', data.receiver?.name ?? data.receiver?.id ?? '')}
        confirmLabel={copy.send}
        cancelLabel={copy.cancel}
        loading={send.isPending}
        onConfirm={confirm}
      />
    </section>
  );
}
