/**
 * "Monthly allowance reached" (ADR BILL-017): shown when a metered action is
 * refused with 402 `USAGE_LIMIT_REACHED`, wherever in the app it happened. The
 * request itself has already rejected; this tells the person which meter is
 * full, when it starts again, and what would let it through: a plan upgrade
 * (`upgrade`) or more credits (`topUp`). Only people who can manage billing
 * get the buttons; the rest are told to ask a workspace owner.
 *
 * Mounted once, at the root, where it listens to every API client's refusals
 * (`onUsageLimitReached` in `@weldsuite/api-client`).
 */

import { lazy, Suspense, useEffect, useState } from 'react';
import { useAtomValue, getDefaultStore } from 'jotai';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { usePermissions } from '@weldsuite/permissions/react';
import { onUsageLimitReached } from '@weldsuite/api-client/usage-limit';
import type { UsageLimitReached } from '@weldsuite/app-api-client/schemas/plan-limits';
import { dismissUsageLimit, showUsageLimit, usageLimitAtom } from '@/lib/api/usage-limit';
import { billingProvider, isFeatureAvailable } from '@/lib/edition';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useBuyCredits, useCreditsBalance } from '@/hooks/queries/use-billing-queries';
import { isBillingDetailsRequired } from '@/hooks/use-billing-details-gate';
import { formatResetDate, meterLabel } from '@/app/settings/billing/usage-meters';

const PricingDialog = lazy(() => import('@/components/pricing-dialog').then((m) => ({ default: m.PricingDialog })));
const BuyCreditsDialog = lazy(() =>
  import('@/app/settings/billing/buy-credits-dialog').then((m) => ({ default: m.BuyCreditsDialog })),
);

export function UsageLimitDialogHost() {
  useEffect(() => onUsageLimitReached(showUsageLimit), []);
  const details = useAtomValue(usageLimitAtom, { store: getDefaultStore() });
  if (!details) return null;
  return <UsageLimitDialog details={details} onClose={dismissUsageLimit} />;
}

type View = 'limit' | 'pricing' | 'top-up';

interface UsageLimitDialogProps {
  details: UsageLimitReached;
  onClose: () => void;
}

export function UsageLimitDialog({ details, onClose }: Readonly<UsageLimitDialogProps>) {
  const { t, language, format } = useI18n();
  const ts = t.settings.billing.usageLimit;
  const meters = t.settings.billing.usageMeters;
  const intl = getIntlLocale(language);
  const { can } = usePermissions();
  const canBuy = can('billing:manage');
  const [view, setView] = useState<View>('limit');

  // Plans and the credit top-up are offered only where this install has them.
  const showUpgrade = canBuy && details.upgrade && isFeatureAvailable('billing');
  const showTopUp = canBuy && details.topUp && isFeatureAvailable('credit-top-up');

  const reason = details.reason === 'wallet_empty' ? ts.walletEmpty : ts.planStops;
  const number = new Intl.NumberFormat(intl);

  return (
    <>
      <Dialog
        open={view === 'limit'}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        {/* The footer's Close is the one close button: two named "Close" would be ambiguous. */}
        <DialogContent className="sm:max-w-[440px]" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{ts.title}</DialogTitle>
            <DialogDescription>
              {format(ts.description, {
                meter: meterLabel(meters, details.meter),
                used: number.format(details.used),
                allowance: number.format(details.allowance),
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>{format(ts.resets, { date: formatResetDate(details.resetsAt, intl) })}</p>
            {canBuy ? <p>{reason}</p> : <p>{ts.askOwner}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {ts.close}
            </Button>
            {showTopUp ? <Button onClick={() => setView('top-up')}>{ts.topUp}</Button> : null}
            {showUpgrade ? <Button onClick={() => setView('pricing')}>{ts.upgrade}</Button> : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Suspense fallback={null}>
        {view === 'pricing' ? (
          <PricingDialog open onOpenChange={(open) => (open ? undefined : setView('limit'))} />
        ) : null}
        {view === 'top-up' ? (
          <TopUpFlow onBack={() => setView('limit')} onClose={onClose} />
        ) : null}
      </Suspense>
    </>
  );
}

/** Buying credits from the dialog; mounted only while it is open, so the balance is read only then. */
function TopUpFlow({ onBack, onClose }: Readonly<{ onBack: () => void; onClose: () => void }>) {
  const { t } = useI18n();
  const router = useRouter();
  const { data: balanceData } = useCreditsBalance();
  const buyCredits = useBuyCredits();
  const balance = (balanceData?.data as { currentBalance?: number } | undefined)?.currentBalance ?? 0;

  const handleBuy = async (amount: number) => {
    try {
      const { url } = await buyCredits.mutateAsync(amount);
      if (url) window.location.href = url;
      else toast.error(t.settings.billing.creditsWallet.purchaseFailed);
    } catch (err) {
      if (isBillingDetailsRequired(err)) {
        // Completing the billing details happens on the billing page.
        toast.info(t.settings.billing.mollie.billingDetailsRequired);
        onClose();
        router.push('/settings/billing');
        return;
      }
      toast.error(t.settings.billing.creditsWallet.purchaseFailed);
    }
  };

  return (
    <BuyCreditsDialog
      open
      onOpenChange={(open) => (open ? undefined : onBack())}
      balance={balance}
      pending={buyCredits.isPending}
      onBuy={(amount) => void handleBuy(amount)}
      priceNote={billingProvider() === 'mollie' ? t.settings.billing.mollie.excludingVat : undefined}
    />
  );
}
