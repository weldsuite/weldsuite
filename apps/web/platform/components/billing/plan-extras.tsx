/**
 * Extra members and extra storage on a plan, by the month (Settings ›
 * Billing). More is paid at once for the rest of the month; fewer ends at the
 * next monthly date, or at once with the money back while the right of
 * withdrawal runs. What is offered, what it costs today and what goes back is
 * the server's to say (`extras` in `GET /billing/subscription`,
 * `rust/modules/core-billing/src/extras.rs`).
 *
 * The texts (`settings.billing.extras`) follow a draft under legal review.
 */

import { useState } from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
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
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import type { BillingDetails } from '@/app/settings/billing/billing-details';
import { formatPlanPrice } from '@/components/settings/plan-pricing';
import { useUpdateExtras } from '@/hooks/queries/use-billing-queries';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import type { BillingExtraItem, BillingExtraKind, BillingExtraResult, BillingExtras } from '@/lib/api/domains/billing';
import { useI18n } from '@/lib/i18n/provider';
import { formatDate } from '@/lib/utils';

/** How many there will be: what is planned, else what there is. */
const wantedOf = (item: BillingExtraItem) => item.scheduledQuantity ?? item.quantity;

export function PlanExtras({
  extras,
  withdrawUntil,
  canManage,
  billingDetails,
  openOnMount,
}: Readonly<{
  extras: BillingExtras;
  /** The last day to withdraw from an order made now, ISO; null for a business. */
  withdrawUntil: string | null;
  canManage: boolean;
  billingDetails: BillingDetails;
  /** Opens this extra's dialog at once, for a link that asks for it (the invite dialog's). */
  openOnMount?: BillingExtraKind;
}>) {
  const { t, format } = useI18n();
  const te = t.settings.billing.extras;
  const [open, setOpen] = useState<BillingExtraKind | null>(
    canManage && !extras.unavailable ? (openOnMount ?? null) : null,
  );
  const detailsGate = useBillingDetailsGate(t.settings.billing.mollie.billingDetailsRequired);

  // One no longer sold stays for who has it.
  const items = extras.items.filter((item) => item.max > 0 || item.quantity > 0);
  if (items.length === 0) return null;

  const chosen = items.find((item) => item.kind === open);
  const date = formatDate(extras.nextChargeAt);
  const reasons = { trial: te.afterTrial, ending: te.planEnding, past_due: te.pastDue };

  const status = (item: BillingExtraItem) => {
    if (item.quantity === 0) return null;
    return item.scheduledQuantity === null
      ? format(te.have, { count: item.quantity })
      : format(te.haveUntil, { count: item.quantity, date, next: item.scheduledQuantity });
  };
  // Nothing changes while a payment is open; otherwise what there is can always end.
  const canChange = (item: BillingExtraItem) =>
    canManage && extras.unavailable !== 'past_due' && (!extras.unavailable || item.quantity > 0);

  return (
    <section aria-labelledby="plan-extras-heading">
      <h2 id="plan-extras-heading" className="text-base font-semibold mb-1">
        {te.title}
      </h2>
      <p className="text-sm text-muted-foreground mb-4 text-pretty">
        {extras.unavailable ? reasons[extras.unavailable] : te.description}
      </p>
      <ul className="border rounded-xl divide-y">
        {items.map((item) => (
          <li key={item.kind} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium">{te[item.kind]}</p>
              <p className="text-sm text-muted-foreground">
                {format(extras.includesVat ? te.perMonth : te.perMonthExclVat, {
                  amount: formatPlanPrice(item.price, extras.currency),
                })}
              </p>
              {status(item) && <p className="text-sm">{status(item)}</p>}
            </div>
            {canChange(item) && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`${item.quantity > 0 ? te.change : te.add}: ${te[item.kind]}`}
                onClick={() => setOpen(item.kind)}
              >
                {item.quantity > 0 ? te.change : te.add}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {chosen && (
        <ExtraDialog
          key={chosen.kind}
          item={chosen}
          extras={extras}
          withdrawUntil={withdrawUntil}
          intercept={detailsGate.intercept}
          onClose={() => setOpen(null)}
        />
      )}
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </section>
  );
}

/** What ordering more of an extra means: the lines above the button, and the button. */
function useOrderChoice(item: BillingExtraItem, extras: BillingExtras, withdrawUntil: string | null) {
  const { t, format } = useI18n();
  const te = t.settings.billing.extras;
  const money = (cents: number) => formatPlanPrice(cents, extras.currency);

  return (added: number) => {
    const terms = { now: money(item.chargeNow * added), date: formatDate(extras.nextChargeAt), amount: money(item.price * added) };
    const paysNow = item.chargeNow > 0;
    return {
      lines: [
        format(paysNow ? te.payNow : te.payLater, terms),
        ...(extras.includesVat ? [] : [te.vatAdded]),
        te.cancelTerms,
        ...(withdrawUntil ? [format(te.withdrawTerms, { date: formatDate(withdrawUntil) })] : []),
      ],
      confirm: format(paysNow ? te.orderNow : t.settings.billing.consumer.orderPerMonth, terms),
    };
  };
}

/** What choosing `quantity` means, as the dialog says it: the lines above the button, and the button. */
function useChoice(item: BillingExtraItem, extras: BillingExtras, withdrawUntil: string | null, quantity: number) {
  const { t, format } = useI18n();
  const te = t.settings.billing.extras;
  const tc = t.settings.billing.consumer;
  const money = (cents: number) => formatPlanPrice(cents, extras.currency);
  const date = formatDate(extras.nextChargeAt);
  const order = useOrderChoice(item, extras, withdrawUntil);

  if (quantity === wantedOf(item)) return { lines: [], confirm: te.change };
  if (quantity > item.quantity) return order(quantity - item.quantity);
  if (quantity === item.quantity) {
    return { lines: [format(te.keeps, { count: quantity, date })], confirm: te.keep };
  }
  const step = item.lower.find((lower) => lower.quantity === quantity) ?? { left: item.quantity, refund: 0 };
  const ended = item.quantity - step.left;
  return {
    lines: [
      ...(ended > 0 ? [format(te.endsNow, { count: ended, extra: te[item.kind], refund: money(step.refund) })] : []),
      ...(step.left > quantity ? [format(ended > 0 ? te.lowered : te.endsLater, { date, count: quantity })] : []),
      ...(item.kind === 'member' ? [] : [te.storageNote]),
    ],
    confirm: ended > 0 ? tc.withdrawConfirm : te.lower,
  };
}

function ExtraDialog({
  item,
  extras,
  withdrawUntil,
  intercept,
  onClose,
}: Readonly<{
  item: BillingExtraItem;
  extras: BillingExtras;
  withdrawUntil: string | null;
  /** Asks for the billing details an order needs, then tries again. */
  intercept: (err: unknown, retry: () => void) => boolean;
  onClose: () => void;
}>) {
  const { t, format } = useI18n();
  const te = t.settings.billing.extras;
  const wanted = wantedOf(item);
  // Nothing can be added while the plan is on trial or ending.
  const top = extras.unavailable ? item.quantity : Math.max(item.max, item.quantity);
  // A first one is what somebody who has none came for.
  const [quantity, setQuantity] = useState(item.quantity === 0 ? Math.min(1, top) : wanted);
  const update = useUpdateExtras();
  const choice = useChoice(item, extras, withdrawUntil, quantity);

  const doneText = (result: BillingExtraResult) => {
    if (quantity > item.quantity) return te.ordered;
    if (result.refund > 0) {
      return format(te.withdrawn, { refund: formatPlanPrice(result.refund, extras.currency) });
    }
    return result.scheduledQuantity !== null && result.effectiveAt
      ? format(te.lowered, { date: formatDate(result.effectiveAt), count: result.scheduledQuantity })
      : te.kept;
  };

  const confirm = async () => {
    try {
      const result = await update.mutateAsync({ kind: item.kind, quantity });
      toast.success(doneText(result));
      onClose();
    } catch (err) {
      if (intercept(err, () => void confirm())) {
        onClose();
        return;
      }
      toast.error(err instanceof Error && err.message ? err.message : te.failed);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !update.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{te[item.kind]}</DialogTitle>
          <DialogDescription>
            {te.dialogDescription}{' '}
            {format(extras.includesVat ? te.perMonth : te.perMonthExclVat, {
              amount: formatPlanPrice(item.price, extras.currency),
            })}.
          </DialogDescription>
        </DialogHeader>

        <div role="group" aria-labelledby="extra-quantity" className="flex items-center justify-between gap-4 rounded-lg border p-4">
          <div>
            <p id="extra-quantity" className="text-sm font-medium">
              {te.quantity}
            </p>
            {!extras.unavailable && quantity >= top && (
              <p className="text-sm text-muted-foreground">{format(te.maximum, { max: top })}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center overflow-hidden rounded-md border">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={te.fewer}
              onClick={() => setQuantity(quantity - 1)}
              disabled={quantity <= 0 || update.isPending}
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <output className="w-8 text-center text-sm font-medium tabular-nums">{quantity}</output>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={te.more}
              onClick={() => setQuantity(quantity + 1)}
              disabled={quantity >= top || update.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div aria-live="polite" className="space-y-1.5 text-sm text-muted-foreground text-pretty">
          {choice.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={update.isPending}>
            {t.common.actions.cancel}
          </Button>
          <Button
            className="h-auto min-h-9 whitespace-normal"
            onClick={() => void confirm()}
            disabled={update.isPending || quantity === wanted}
          >
            {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {choice.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
