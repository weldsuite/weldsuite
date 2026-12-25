/**
 * What a private person is told right where they order a plan: a button that
 * says the order means paying, and above it the first payment, the renewal,
 * how to cancel and the right of withdrawal. Business workspaces have no
 * `consumer` in `GET /billing/subscription` and see none of it.
 *
 * The texts (`settings.billing.consumer`) follow a draft under legal review;
 * the dates come from the server (`rust/modules/core-billing/src/consumer.rs`).
 */

import { useI18n } from '@/lib/i18n/provider';
import { formatDate, formatDayMonth } from '@/lib/utils';
import type { BillingConsumerOrder } from '@/lib/api/domains/billing';

export type OrderCycle = 'monthly' | 'yearly';

export function orderCycleOf(yearly: boolean): OrderCycle {
  return yearly ? 'yearly' : 'monthly';
}

/** When the first payment is: at once at a checkout, or when the trial ends. */
type FirstPayment = 'now' | 'after-trial';

/** The order button's text, for a price with VAT in it (`€10`). */
export function useOrderButtonText() {
  const { t, format } = useI18n();
  const tc = t.settings.billing.consumer;
  return (order: BillingConsumerOrder, cycle: OrderCycle, amount: string, firstPayment: FirstPayment): string => {
    if (firstPayment === 'now') return format(cycle === 'yearly' ? tc.orderPerYear : tc.orderPerMonth, { amount });
    return format(cycle === 'yearly' ? tc.orderTrialPerYear : tc.orderTrialPerMonth, {
      amount,
      date: formatDayMonth(order.trialEndsAt),
    });
  };
}

/** The text of a checkout's button: `fallback`, unless a private person orders there. */
export function useCheckoutButtonText() {
  const orderButtonText = useOrderButtonText();
  return (order: BillingConsumerOrder | null, cycle: OrderCycle, amount: string, fallback: string): string =>
    order ? orderButtonText(order, cycle, amount, 'now') : fallback;
}

/** The terms of the order, above its button. */
export function ConsumerOrderTerms({
  order,
  cycle,
  amount,
  firstPayment,
  isChange = false,
  className,
}: Readonly<{
  order: BillingConsumerOrder;
  cycle: OrderCycle;
  /** The price of a cycle, VAT included. */
  amount: string;
  firstPayment: FirstPayment;
  /** Another plan for a contract that runs: the right of withdrawal doesn't start again. */
  isChange?: boolean;
  className?: string;
}>) {
  const { t, format } = useI18n();
  const tc = t.settings.billing.consumer;
  return (
    <div className={className}>
      <ul className="space-y-1.5 text-xs leading-4 text-muted-foreground text-pretty">
        {firstPayment === 'after-trial' && (
          <li>{format(tc.trialTerms, { date: formatDate(order.trialEndsAt), amount })}</li>
        )}
        <li>{cycle === 'yearly' ? tc.renewsYearly : tc.renewsMonthly}</li>
        {!isChange && <li>{format(tc.withdrawTerms, { date: formatDate(order.withdrawUntil) })}</li>}
      </ul>
    </div>
  );
}
