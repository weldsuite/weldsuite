/**
 * Finance › Invoicing (edition feature `books-time-billing`): what of a project is invoiced, in
 * draft and still to invoice, from WeldBooks (`/api/accounting-projects/:id/finance`), with the
 * costs booked to it. "Create invoice" opens the Unbilled time page for this project. A project
 * without a customer, or one that isn't billed, says so and links to its settings.
 * Below the figures, the installments of a fixed price (`installments-section.tsx`).
 * Each figure is per currency: a project billed in two shows both, never a made-up total.
 */

import { Clock, FilePen, Receipt, Wallet } from 'lucide-react';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { isTimeBillingAvailable, useProjectInvoicing } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import type { FinanceAmount } from '@/lib/api/domains/weldbooks-time-billing';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useParams } from '@/lib/router';
import { describeSums } from '@/lib/weldbooks/contact-page';
import { FlowFinanceInvoicingSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';
import { useFinanceEnv } from '../_components/finance-parts';
import { formatExactMoney } from '../_lib/finance';
import { InstallmentsSection } from './_components/installments-section';

/** One figure of the page: the first currency in full, the others under it. */
function AmountCard({
  label,
  amounts,
  icon,
  hint,
}: Readonly<{ label: string; amounts: readonly FinanceAmount[]; icon: typeof Wallet; hint?: string }>) {
  const { t } = useI18n();
  const { intlLocale } = useFinanceEnv();
  const formatMoney = (value: number | string | null | undefined, currency?: string | null) => formatExactMoney(value, currency, intlLocale);
  const sums = describeSums(amounts, formatMoney);
  const others = sums.others.length > 0 ? t.weldbooksContactPage.tiles.moreCurrencies.replace('{amounts}', sums.others.join(', ')) : null;
  return <KpiCard label={label} value={sums.primary} icon={icon} hint={others ?? hint} />;
}

export default function ProjectInvoicingPage() {
  const { t } = useI18n();
  const copy = t.weldbooksContactPage.flow.finance;
  const { projectId = '' } = useParams<{ projectId: string }>();
  const permissions = usePermissionsMaybe();
  const { intlLocale } = useFinanceEnv();
  const canRead = permissions?.can('invoices:read') ?? false;
  const query = useProjectInvoicing(projectId, { enabled: canRead });

  if (!isTimeBillingAvailable()) return <EditionUnavailablePage />;
  if (!permissions || !canRead) {
    return <p className="p-6 text-center text-sm text-muted-foreground">{copy.noAccess}</p>;
  }
  if (query.isLoading) return <FlowFinanceInvoicingSkeleton />;
  if (query.isError || !query.data) {
    return <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  }

  const data = query.data;
  const canInvoice = permissions.can('invoices:create') && permissions.can('time:read');
  const unbilledHours = (data.unbilled ?? []).reduce((sum, row) => sum + Number(row.hours), 0);
  let blocked: string | null = null;
  if (!data.isBillable) blocked = copy.notBillable;
  else if (!data.customer) blocked = copy.noCustomer;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{copy.title}</h2>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </div>
        {canInvoice && (unbilledHours > 0 || (data.unbilledCosts ?? []).length > 0) ? (
          <Button asChild>
            <Link href={`/weldbooks/time/unbilled?projectId=${encodeURIComponent(projectId)}`}>{copy.createInvoice}</Link>
          </Button>
        ) : null}
      </div>

      {blocked ? (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {blocked}{' '}
          <Link href={`/weldflow/project/${encodeURIComponent(projectId)}/settings`} className="text-primary underline-offset-2 hover:underline">
            {copy.openSettings}
          </Link>
        </p>
      ) : null}

      <KpiGrid fit="container" className="@[20rem]:grid-cols-1 @[28rem]:grid-cols-2 @[40rem]:grid-cols-3 @[60rem]:grid-cols-4">
        <AmountCard label={copy.invoiced} amounts={data.invoiced} icon={Receipt} />
        <AmountCard label={copy.draft} amounts={data.draft} icon={FilePen} />
        {data.unbilled ? (
          <>
            <KpiCard
              label={copy.unbilled}
              value={t.weldbooksContactPage.unbilled.hours.replace('{hours}', new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(unbilledHours))}
              icon={Clock}
            />
            <AmountCard label={copy.unbilledAmount} amounts={data.unbilled} icon={Clock} />
          </>
        ) : null}
        {data.unbilledCosts ? <AmountCard label={copy.unbilledCosts} amounts={data.unbilledCosts} icon={Wallet} /> : null}
        {data.costs ? <AmountCard label={copy.costs} amounts={data.costs} icon={Wallet} /> : null}
      </KpiGrid>

      <InstallmentsSection projectId={projectId} />
    </div>
  );
}
