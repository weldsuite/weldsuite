import { useMemo } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDomainRenewalPrice, useRenewDomain } from '@/hooks/queries/use-host-queries';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import { billingDetailsFromSettings, type WorkspaceBillingSettings } from '@/app/settings/billing/billing-details';
import { redirectToCheckout, renewErrorMessage } from '@/lib/host/domain-purchase-client';
import { useI18n } from '@/lib/i18n/provider';
import { formatDomainPrice } from '../lib/format-domain-price';

interface RenewDomainDialogProps {
  /** The domain to renew; the dialog is open while this is set. */
  domain: { id: string; fullDomain?: string | null; name?: string | null } | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Confirm, renew, toast. The renewal charges the saved Mollie mandate; a
 * workspace without one is sent to a Mollie checkout instead.
 */
export function RenewDomainDialog({ domain, onOpenChange }: Readonly<RenewDomainDialogProps>) {
  const { t, language } = useI18n();
  const td = t.host.domainDetail;
  const renew = useRenewDomain();
  const renewal = useDomainRenewalPrice(domain?.id ?? null);
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );
  const detailsGate = useBillingDetailsGate(t.host.registration.billingDetailsRequired);
  const domainName = domain ? domain.fullDomain || domain.name || '' : '';

  // Private people see what they pay, VAT included, before they confirm.
  const price = renewal.data?.priceIncludesVat
    ? formatDomainPrice(renewal.data.price, renewal.data.currency, language)
    : null;
  const description = price
    ? td.renewDescriptionInclVat.replace('{price}', price)
    : td.renewDescription;

  const confirm = async () => {
    if (!domain) return;
    try {
      const result = await renew.mutateAsync(domain.id);
      if (result.renewal === 'checkout' && result.checkoutUrl) {
        toast.success(td.renewRedirecting);
        redirectToCheckout(result.checkoutUrl);
        return;
      }
      toast.success(
        result.renewal === 'pending' ? td.renewPending : td.renewDone.replace('{domain}', domainName),
      );
      onOpenChange(false);
    } catch (err) {
      // Missing billing details: collect them, then renew again.
      if (detailsGate.intercept(err, () => void confirm())) {
        onOpenChange(false);
        return;
      }
      toast.error(
        renewErrorMessage(err, {
          paymentRequired: td.renewPaymentRequired,
          unavailable: td.renewUnavailable,
          fallback: td.renewFailed,
        }),
      );
    }
  };

  return (
    <>
      <ConfirmDialog
        open={domain !== null}
        onOpenChange={onOpenChange}
        title={td.renewTitle.replace('{domain}', domainName)}
        description={description.replace('{domain}', domainName)}
        confirmLabel={td.renewConfirm}
        loading={renew.isPending || (domain !== null && renewal.isLoading)}
        onConfirm={confirm}
      />
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </>
  );
}
