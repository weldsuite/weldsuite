/**
 * Plan price and VAT helpers for the Plans page's checkout
 * (`billing-settings-section.tsx`), the Billing page, the seats dialog
 * (`components/billing/manage-seats.tsx`) and the trial screen
 * (`components/billing/start-trial-gate.tsx`).
 */
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { BillingVatPreview } from '@/lib/api/domains/billing';

/** What `hasRunningPlan` reads: Global's and Mollie's subscription both fit. */
export interface PlanOfSubscription {
  planId?: string | null;
  planSlug?: string | null;
  status?: string | null;
  /** `mollie` on a subscription billed through Mollie (the EU edition). */
  provider?: string | null;
  /**
   * Mollie only: cents per cycle, before VAT, while a paid period runs; 0
   * when staff made the seats free.
   */
  pricePerCycle?: number;
}

/** A paid subscription on Global: running, the trial excluded. */
const PAID_STATUSES = new Set(['active', 'past_due']);

/**
 * Whether a subscribed plan is running, with seats to change in place.
 * Mollie's subscription sends its price only while a paid period runs, and
 * the price may be 0: staff can make a workspace's seats free, and its seats
 * still change (at no charge). A comp, a trial and a plan that ended into its
 * grace period send none, and changing their seats is refused; a trial of a
 * plan is the exception (its changes apply at once, with no charge). Global sends
 * no price, so there an active or past-due plan other than Free counts.
 */
export function hasRunningPlan(subscription: PlanOfSubscription | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.provider === 'mollie') {
    // A trial sends no price yet, but its plan runs: seats change at once, at no charge.
    if (subscription.status === 'trialing') return !!subscription.planId;
    return typeof subscription.pricePerCycle === 'number';
  }
  return (
    !!subscription.planId &&
    (subscription.planSlug ?? 'free').toLowerCase() !== 'free' &&
    PAID_STATUSES.has(subscription.status ?? '')
  );
}

/** Cents as a price: whole amounts drop the decimals (`€49`), others keep two (`€42.50`). */
export function formatPlanPrice(cents: number, currency: string = 'USD'): string {
  const amount = cents / 100;
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** An amount with its cents always shown (`€50.00`), for a column of figures that has to line up. */
export function formatPlanAmount(cents: number, currency: string = 'USD'): string {
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/**
 * The VAT on `net` cents at `rateBps` (2100 is 21%), rounded half up: how the
 * server totals a charge line (`vat_of`, rust/modules/core-billing/src/vat.rs),
 * so the summary shows the amount Mollie charges.
 */
export function vatOfCents(net: number, rateBps: number): number {
  if (net <= 0 || rateBps <= 0) return 0;
  return Math.floor((net * rateBps + 5000) / 10000);
}

/** `21`, `25.5` (`25,5` in Dutch): a rate in basis points as a percentage. */
export function vatRateText(rateBps: number, language: string): string {
  return new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(rateBps / 100);
}

/** A country's name in the UI language (`NL` → "Netherlands"), else its code. */
export function countryName(code: string, language: string): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The VAT copy `vatHint` picks from (`settings.billing.mollie`). */
export interface VatHintCopy {
  vatDomestic: string;
  vatReverseCharge: string;
  vatOss: string;
  vatOutsideEu: string;
  vatNumberNotConfirmed: string;
}

/** Why the VAT is what it is, from `GET /billing/vat`: whose VAT, reverse charge, or none outside the EU. */
export function vatHint(
  preview: BillingVatPreview,
  language: string,
  m: VatHintCopy,
  fill: (text: string, values: Record<string, string>) => string,
): string | null {
  const vat = preview.vat;
  if (!vat) return null;
  const country = countryName(vat.country, language);
  switch (vat.treatment) {
    case 'domestic':
      return fill(m.vatDomestic, { country });
    case 'reverse_charge':
      return fill(m.vatReverseCharge, { country });
    case 'oss':
      return preview.vatNumberStatus === 'invalid' ? m.vatNumberNotConfirmed : fill(m.vatOss, { country });
    case 'outside_eu':
      return m.vatOutsideEu;
    default:
      return null;
  }
}
