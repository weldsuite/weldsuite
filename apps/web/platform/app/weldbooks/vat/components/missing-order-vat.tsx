import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { useAddMissingOrderVat, useMissingOrderVat } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { MissingOrderVat as MissingDocument } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

const SUMMARY = 'w-fit cursor-pointer rounded-sm font-medium underline-offset-2 hover:underline focus-visible:outline-2';

function DocumentList({ documents }: Readonly<{ documents: MissingDocument[] }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.orderVat;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  return (
    <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto">
      {documents.map((row) => (
        <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
          <Link href={`/weldbooks/invoices/${encodeURIComponent(row.id)}`} className="font-medium underline underline-offset-2">
            {row.number ?? row.id}
          </Link>
          <span>{formatDate(row.date)}</span>
          {row.reason ? <span>{copy.reasons[row.reason]}</span> : null}
          <span className="ml-auto tabular-nums">
            {row.reverseCharge
              ? copy.euBusiness.replace('{amount}', formatMoney(row.taxableAmount))
              : copy.tax.replace('{amount}', formatMoney(row.taxAmount))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Webshop invoices that were booked without a VAT rate, so their VAT, or their
 * place in box 3b and the ICP, never reached the return: added on request in periods that are not filed, listed otherwise.
 */
export function MissingOrderVat() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.orderVat;
  const { formatMoney } = useWeldbooksFormat();
  const canAdd = useCan('reports:update');
  const { data } = useMissingOrderVat();
  const add = useAddMissingOrderVat();
  const [confirming, setConfirming] = useState(false);

  const documents = data ?? [];
  const open = documents.filter((row) => row.reason === null);
  const euBusiness = open.filter((row) => row.reverseCharge);
  const blocked = documents.filter((row) => row.reason !== null);
  const fill = (text: string) =>
    text
      .replace('{count}', String(open.length))
      .replace('{tax}', formatMoney(open.reduce((sum, row) => sum + row.taxAmount, 0)));

  const confirm = async () => {
    try {
      const { added } = await add.mutateAsync();
      toast.success(copy.added.replace('{count}', String(added)), { description: copy.addedHint });
      setConfirming(false);
    } catch (err) {
      toast.error(copy.failed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <>
      {open.length > 0 ? (
        <div className="px-4 pt-4 sm:px-6">
          <InfoBanner variant="warning" title={copy.title} data-testid="missing-order-vat">
            <p>{fill(copy.open)}</p>
            {euBusiness.length > 0 ? (
              <p className="mt-1">
                {copy.openEuBusiness
                  .replace('{count}', String(euBusiness.length))
                  .replace('{amount}', formatMoney(euBusiness.reduce((sum, row) => sum + row.taxableAmount, 0)))}
              </p>
            ) : null}
            <details className="mt-2">
              <summary className={SUMMARY}>{copy.list}</summary>
              <DocumentList documents={open} />
            </details>
            {canAdd ? (
              <Button size="sm" variant="outline" className="mt-3" onClick={() => setConfirming(true)}>
                {copy.add}
              </Button>
            ) : null}
          </InfoBanner>
        </div>
      ) : null}
      {blocked.length > 0 ? (
        <details className="px-4 pt-4 text-sm sm:px-6" data-testid="blocked-order-vat">
          <summary className={SUMMARY}>{copy.blocked.replace('{count}', String(blocked.length))}</summary>
          <p className="mt-2 text-muted-foreground">{copy.blockedHint}</p>
          <DocumentList documents={blocked} />
        </details>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={copy.confirmTitle}
        description={fill(copy.confirm)}
        confirmLabel={copy.add}
        loading={add.isPending}
        onConfirm={confirm}
      />
    </>
  );
}
