/**
 * What a phone number costs and who pays it (ADR CALL-014). Where plans are
 * billed through Mollie, a number is a monthly line on the plan's bill, in
 * euros before VAT. A workspace that bill doesn't reach pays from its bought
 * credits instead. Calls always come out of the credits.
 */

import type { AutoTopUpSettings } from '@weldsuite/app-api-client/schemas/credits';
import type { NumberBilling } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { formatBillingAmount } from '@/app/settings/billing/billing-details';
import { getLocale } from '@/lib/i18n';
import { apiErrorCode } from '@/lib/partner/api-errors';

/** Who pays, when the search didn't say: a server without plan billing, or a purchase picked up after a top-up. */
export const CREDITS_PAY: NumberBilling = {
  payer: 'credits',
  hasPaymentMethod: false,
  pastDue: false,
  renewsAt: null,
};

interface CreditsText {
  tokensOne: string;
  tokensOther: string;
}

/** Cents as euros. */
export function euroText(cents: number): string {
  return formatBillingAmount(cents, 'EUR', getLocale());
}

/** Credits with what they are worth, so a balance reads as money too: "1,250 credits (€12.50)". A credit is a cent. */
export function creditsText(count: number, t: CreditsText): string {
  const locale = getLocale();
  // Not `plural()`: it fills in {count} unformatted, so the grouping would never show.
  const template = new Intl.PluralRules(locale).select(count) === 'one' ? t.tokensOne : t.tokensOther;
  const credits = template.replace('{count}', new Intl.NumberFormat(locale).format(count));
  return `${credits} (${euroText(count)})`;
}

/** A price in the money its payer uses: credits, or euros on the plan's bill. */
export function priceText(cents: number, billing: NumberBilling, t: CreditsText): string {
  return billing.payer === 'credits' ? creditsText(cents, t) : euroText(cents);
}

/** What keeps the plan from paying for a number. */
export type NumberBillingProblem = 'planRequired' | 'paymentOutstanding' | 'paymentMethodRequired' | 'paymentFailed';

/** What would refuse a purchase as things stand, so it shows before anyone fills in a registration. */
export function billingProblem(billing: NumberBilling): NumberBillingProblem | null {
  if (billing.payer === 'plan_required') return 'planRequired';
  if (billing.payer === 'credits') return null;
  if (billing.pastDue) return 'paymentOutstanding';
  return billing.hasPaymentMethod ? null : 'paymentMethodRequired';
}

const REFUSALS: Readonly<Record<string, NumberBillingProblem>> = {
  PAID_PLAN_REQUIRED: 'planRequired',
  PAYMENT_OUTSTANDING: 'paymentOutstanding',
  PAYMENT_METHOD_REQUIRED: 'paymentMethodRequired',
  PAYMENT_FAILED: 'paymentFailed',
};

/** The problem behind a purchase the plan's billing refused, or null for any other error. */
export function parseBillingProblem(error: unknown): NumberBillingProblem | null {
  return REFUSALS[apiErrorCode(error) ?? ''] ?? null;
}

/** Whether auto top-up can be switched on with the purchase: it runs here, is off, and has a payment method to charge. */
export function canOfferAutoTopUp(settings: AutoTopUpSettings | undefined): settings is AutoTopUpSettings {
  return Boolean(settings?.available && !settings.enabled && settings.paymentMethod);
}
