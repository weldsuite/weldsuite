/**
 * How a private person leaves a plan, next to cancelling it (Settings ›
 * Billing): withdrawing from the contract in its first 14 days, and stopping
 * a yearly plan on any day after its first year. Both pay back at once, to
 * the payment method used. Business workspaces have no `consumer` in
 * `GET /billing/subscription` and see neither.
 *
 * The texts (`settings.billing.consumer`) follow a draft under legal review;
 * what is allowed and what goes back is the server's to say
 * (`rust/modules/core-billing/src/consumer.rs`).
 */

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@weldsuite/ui/components/alert-dialog';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { useEndPlanNow, useWithdrawFromPlan } from '@/hooks/queries/use-billing-queries';
import { useI18n } from '@/lib/i18n/provider';
import { formatPlanPrice } from '@/components/settings/plan-pricing';
import { formatDate } from '@/lib/utils';
import type { BillingConsumerRefund, BillingConsumerWithdrawal } from '@/lib/api/domains/billing';

const refundText = ({ refund, currency }: BillingConsumerRefund) => formatPlanPrice(refund, currency);

/** The right of withdrawal while it runs: until when, and the button. */
export function WithdrawFromContract({
  planName,
  withdraw,
}: Readonly<{ planName: string; withdraw: BillingConsumerWithdrawal }>) {
  const { t, format } = useI18n();
  const tc = t.settings.billing.consumer;
  const [open, setOpen] = useState(false);
  const withdrawal = useWithdrawFromPlan();

  const confirm = async () => {
    try {
      await withdrawal.mutateAsync();
      setOpen(false);
      toast.success(tc.withdrawDone);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : tc.withdrawFailed);
    }
  };

  return (
    <section
      aria-labelledby="withdraw-heading"
      className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
    >
      <div className="min-w-0 flex-1 basis-72 space-y-1">
        <h2 id="withdraw-heading" className="text-sm font-medium">
          {tc.withdrawTitle}
        </h2>
        <p className="text-sm text-muted-foreground text-pretty">
          {format(tc.withdrawDescription, { plan: planName, date: formatDate(withdraw.until) })}
        </p>
      </div>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {tc.withdrawButton}
      </Button>

      <AlertDialog open={open} onOpenChange={(next) => !withdrawal.isPending && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tc.withdrawConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {format(tc.withdrawConfirmBody, { plan: planName })}{' '}
              {withdraw.refund > 0 ? format(tc.refund, { amount: refundText(withdraw) }) : tc.noRefund}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={withdrawal.isPending}>{tc.keepPlan}</AlertDialogCancel>
            {/* Not an AlertDialogAction: the dialog stays until the server took it. */}
            <Button onClick={() => void confirm()} disabled={withdrawal.isPending}>
              {withdrawal.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {tc.withdrawConfirm}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * Stopping a yearly plan after its first year: today with the unused days
 * paid back, or at the end of the year as cancelling does. A plan that was
 * cancelled already only offers today.
 */
export function StopYearlyPlanDialog({
  open,
  onOpenChange,
  planName,
  periodEnd,
  endNow,
  onStopLater,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  planName: string;
  /** The end of the year paid for. */
  periodEnd: string | null;
  endNow: BillingConsumerRefund;
  /** Cancels at the end of the year; absent when that was done already. */
  onStopLater?: () => Promise<void>;
}>) {
  const { t, format } = useI18n();
  const tc = t.settings.billing.consumer;
  const [when, setWhen] = useState<'today' | 'later'>('today');
  const [busy, setBusy] = useState(false);
  const stop = useEndPlanNow();
  const later = onStopLater && periodEnd ? { stop: onStopLater, date: formatDate(periodEnd) } : null;

  const confirm = async () => {
    setBusy(true);
    try {
      if (later && when === 'later') {
        await later.stop();
      } else {
        await stop.mutateAsync();
        toast.success(tc.stopDone);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : tc.stopFailed);
    } finally {
      setBusy(false);
    }
  };

  const today = format(tc.stopTodayDescription, { amount: refundText(endNow) });
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tc.stopTitle}</DialogTitle>
          <DialogDescription>
            {tc.stopDescription} {later ? null : today}
          </DialogDescription>
        </DialogHeader>
        {later && (
          <RadioGroup
            aria-label={tc.stopTitle}
            value={when}
            onValueChange={(value) => setWhen(value === 'later' ? 'later' : 'today')}
            disabled={busy}
          >
            <StopOption value="today" label={tc.stopToday} description={today} />
            <StopOption
              value="later"
              label={format(tc.stopLater, { date: later.date })}
              description={format(tc.stopLaterDescription, { plan: planName })}
            />
          </RadioGroup>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc.keepPlan}
          </Button>
          <Button onClick={() => void confirm()} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {tc.stopConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StopOption({ value, label, description }: Readonly<{ value: string; label: string; description: string }>) {
  const id = `stop-plan-${value}`;
  return (
    <Label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal has-[[data-state=checked]]:border-foreground"
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground text-pretty">{description}</span>
      </span>
    </Label>
  );
}
