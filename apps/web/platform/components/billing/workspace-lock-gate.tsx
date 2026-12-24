
/**
 * WorkspaceLockGate — the app's two billing gates.
 *
 * 1. No plan yet: a new workspace has to start its free trial. While
 *    `GET /api/billing/subscription` answers `trialAvailable: true` the app
 *    renders `StartTrialGate` instead (`start-trial-gate.tsx`, decided in
 *    `trial-gate.ts`), including the screens for coming back from Mollie's
 *    card step. `isLocked` is false in that state.
 * 2. Post-trial paywall.
 *
 * When a workspace's 14-day trial (or subscription) ends without a payment
 * method on file, `GET /api/billing/subscription` answers `isLocked: true`.
 * This component blocks the ENTIRE app behind a full-screen, non-dismissible
 * overlay in that case — see `apps/web/platform/components/app-shell-client.tsx`
 * for where it's wired in (wraps `<PlatformShell>`, so the sidebar + content
 * render nothing while locked; only `/auth`, `/onboarding`, `/invite` and the
 * other "minimal routes" bypass it entirely).
 *
 * Owners/admins get a primary CTA that starts the exact same Stripe Checkout
 * flow as the Plans settings page (`billing-settings-section.tsx`):
 * `POST /billing/checkout` with the plan `lockoutPlan` picks (Business where it is offered), then redirect to the
 * returned `url`. Regular members see a message to ask an owner/admin.
 */

import { useEffect, useMemo } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { differenceInCalendarDays } from 'date-fns';
import { formatDate } from '@/lib/utils';
import { toast } from 'sonner';
import { useOrganization } from '@/lib/auth';
import { usePermissions } from '@weldsuite/permissions/react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import {
  useSubscription,
  useBillingPlans,
  useBillingCheckoutStatus,
  useChangePlan,
} from '@/hooks/queries/use-billing-queries';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import { billingDetailsFromSettings, type WorkspaceBillingSettings } from '@/app/settings/billing/billing-details';
import type { BillingSubscriptionResponse } from '@/lib/api/domains/billing';
import { StartTrialGate } from './start-trial-gate';
import { billedSeats } from '@/components/settings/plan-pricing';
import { lockoutPlan, resolveTrialGateView } from './trial-gate';
import { useTrialReturn } from './use-trial-return';

interface LockoutCopy {
  deletionWarningWithDays: string;
  deletionWarning: string;
}

/** Pure extraction of the deletion-warning copy selection (no lock/redirect logic). */
function getDeletionCopy(
  ts: LockoutCopy,
  deletionDate: Date | null,
  daysUntilDeletion: number | null,
): string | null {
  if (!deletionDate) return null;
  if (daysUntilDeletion !== null && daysUntilDeletion >= 0) {
    return ts.deletionWarningWithDays
      .replace('{date}', formatDate(deletionDate))
      .replace('{days}', String(daysUntilDeletion));
  }
  return ts.deletionWarning.replace('{date}', formatDate(deletionDate));
}

interface WorkspaceLockGateProps {
  children: React.ReactNode;
}

export function WorkspaceLockGate({ children }: Readonly<WorkspaceLockGateProps>) {
  const { organization } = useOrganization();
  const { isOwner, role, can } = usePermissions();
  const trialReturn = useTrialReturn();
  // Back from Mollie the trial starts when the webhook settles the payment, so poll until it has.
  const waitingForTrial = trialReturn.checkoutId !== null && !trialReturn.waitedTooLong;
  const { data: subscription, isLoading: isSubscriptionLoading, refetch: refetchSubscription } = useSubscription({
    refetchInterval: waitingForTrial ? 2000 : false,
  });
  const { data: checkoutStatus } = useBillingCheckoutStatus(trialReturn.checkoutId);

  // Not waiting for a trial (any other checkout, or the trial has started): the
  // billing page Mollie returned to shows how the checkout ended.
  const { dismiss: dismissTrialReturn, checkoutId: trialCheckoutId } = trialReturn;
  const trialAvailable = subscription?.trialAvailable;
  useEffect(() => {
    if (trialCheckoutId && subscription && trialAvailable !== true) dismissTrialReturn();
  }, [trialCheckoutId, subscription, trialAvailable, dismissTrialReturn]);

  const isLocked = subscription?.isLocked === true;
  // Owners always qualify; ADMIN is the other workspace role that can manage
  // billing (MEMBER / VIEWER cannot). `role` comes from the same resolver the
  // rest of the platform uses for permission checks.
  const canManageBilling = isOwner || role === 'ADMIN' || can('billing:manage');
  const trialView = resolveTrialGateView({
    subscription,
    canManageBilling,
    trialReturn: trialReturn.trialReturn,
    checkoutStatus: checkoutStatus?.status,
    waitedTooLong: trialReturn.waitedTooLong,
  });

  // While the subscription query is in flight, render children — never flash
  // the paywall before we actually know the lock state.
  if (isSubscriptionLoading) {
    return <>{children}</>;
  }

  if (subscription && trialView !== 'none') {
    return (
      <StartTrialGate
        view={trialView}
        subscription={subscription}
        onTryAgain={trialReturn.clear}
        onCheckAgain={() => {
          trialReturn.waitAgain();
          void refetchSubscription();
        }}
      />
    );
  }

  if (!isLocked) {
    return <>{children}</>;
  }

  return (
    <LockedWorkspace
      subscription={subscription}
      workspaceName={organization?.name || subscription?.planName || ''}
      canManageBilling={canManageBilling}
    />
  );
}

/** The post-trial paywall: pay (through Mollie) or the workspace is deleted. */
function LockedWorkspace({
  subscription,
  workspaceName,
  canManageBilling,
}: Readonly<{ subscription: BillingSubscriptionResponse | undefined; workspaceName: string; canManageBilling: boolean }>) {
  const { t } = useI18n();
  const ts = t.settings.billing.lockout;
  const { data: plansData, isLoading: isPlansLoading } = useBillingPlans(canManageBilling);
  const changePlanMutation = useChangePlan();
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );
  const detailsGate = useBillingDetailsGate(t.settings.billing.mollie.billingDetailsRequired);

  const usedSeats = Math.max(subscription?.usedSeats ?? 1, 1);
  const targetPlan = useMemo(
    () => lockoutPlan(plansData?.plans, subscription?.planId, usedSeats),
    [plansData, subscription?.planId, usedSeats],
  );

  const scheduledDeletionAt = subscription?.scheduledDeletionAt;
  const deletionDate = scheduledDeletionAt ? new Date(scheduledDeletionAt) : null;
  const daysUntilDeletion = deletionDate ? differenceInCalendarDays(deletionDate, new Date()) : null;

  const deletionCopy = getDeletionCopy(ts, deletionDate, daysUntilDeletion);

  const isCheckingOut = changePlanMutation.isPending;

  const handleAddPaymentMethod = async () => {
    if (!targetPlan) {
      toast.error(ts.noPlanAvailable);
      return;
    }
    try {
      const result = await changePlanMutation.mutateAsync({
        planId: targetPlan.id,
        seats: billedSeats(targetPlan, usedSeats),
        cycle: 'monthly',
      });
      if (result?.url) {
        window.location.href = result.url;
        return;
      }
      toast.error(ts.checkoutFailed);
    } catch (err) {
      // No billing details yet: the dialog opens, and the checkout runs again once they are saved.
      if (detailsGate.intercept(err, () => void handleAddPaymentMethod())) return;
      toast.error(err instanceof Error ? err.message : ts.checkoutFailed);
    }
  };

  return (
    // Below the dialog layer (z-50), so the billing details dialog shows over it.
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-background p-4">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
            <AlertTriangle className="h-6 w-6 text-destructive" />
          </div>
          <CardTitle className="text-xl">{ts.title}</CardTitle>
          <CardDescription>{ts.description.replace('{workspace}', workspaceName)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {deletionCopy && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-center text-sm text-destructive">
              {deletionCopy}
            </div>
          )}

          {canManageBilling ? (
            <Button
              className="w-full"
              onClick={handleAddPaymentMethod}
              disabled={isCheckingOut || isPlansLoading || !targetPlan}
            >
              {isCheckingOut ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {ts.addingPaymentMethod}
                </>
              ) : (
                ts.addPaymentMethod
              )}
            </Button>
          ) : (
            <p className="text-center text-sm text-muted-foreground">{ts.askOwner}</p>
          )}
        </CardContent>
      </Card>
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </div>
  );
}
