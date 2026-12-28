/**
 * Plan price and VAT helpers for the Plans page's checkout
 * (`billing-settings-section.tsx`), the Billing page, the seats dialog
 * (`components/billing/manage-seats.tsx`) and the trial screen
 * (`components/billing/start-trial-gate.tsx`).
 */
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { BillingVatPreview } from '@/lib/api/domains/billing';
import type { Billing } from '@/lib/api/types/apps/billing.types';

/** What `hasRunningPlan` reads: Global's and Mollie's subscription both fit. */
export interface PlanOfSubscription {
  planId?: string | null;
  planSlug?: string | null;
  status?: string | null;
  /** `mollie` on a subscription billed through Mollie (the EU edition). */
  provider?: string | null;
  /**
   * Mollie only: cents per cycle, before VAT unless the plan's price includes
   * it, while a paid period runs; 0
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

/** The decimals of a price in cents: none for a whole amount, else both (`€31.90`, never `€31.9`). */
export function priceFractionDigits(cents: number) {
  return { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 };
}

/** Cents as a price: whole amounts drop the decimals (`€49`), others keep two (`€42.50`). */
export function formatPlanPrice(cents: number, currency: string = 'USD'): string {
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'currency',
    currency: currency,
    ...priceFractionDigits(cents),
  }).format(cents / 100);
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

/**
 * What is left of `gross` cents once the VAT in it at `rateBps` is taken out,
 * rounded half up: `net_of` in rust/modules/core-billing/src/vat.rs. The VAT
 * is the rest, so the two always add up to `gross`.
 */
export function netOfCents(gross: number, rateBps: number): number {
  if (gross <= 0 || rateBps <= 0) return gross;
  const divisor = 10000 + rateBps;
  return Math.floor((gross * 10000 + Math.floor(divisor / 2)) / divisor);
}

/** What a plan's price is for, and whether VAT is in it. */
export type PlanPriceTerms = Pick<Billing.BillingPlan, 'flatPrice' | 'priceIncludesVat'>;

/** The seats the plan's price is multiplied by: one when it is a flat price. */
export function billedSeats(plan: Pick<PlanPriceTerms, 'flatPrice'>, seats: number): number {
  return plan.flatPrice ? 1 : seats;
}

/**
 * The VAT and the total of `amount` cents of the plan at `rateBps`: added on
 * top, or already in it. While the rate is unknown the VAT is `null` and the
 * total is the amount.
 */
export function planCharge(
  plan: Pick<PlanPriceTerms, 'priceIncludesVat'>,
  amount: number,
  rateBps: number | null | undefined,
): { tax: number | null; total: number } {
  if (rateBps === null || rateBps === undefined) return { tax: null, total: amount };
  if (plan.priceIncludesVat) return { tax: amount - netOfCents(amount, rateBps), total: amount };
  const tax = vatOfCents(amount, rateBps);
  return { tax, total: amount + tax };
}

/** `text`, marked "incl. VAT" when the plan's price includes it. */
export function markInclVat(plan: Pick<PlanPriceTerms, 'priceIncludesVat'>, text: string, copy: { inclVat: string }): string {
  return plan.priceIncludesVat ? `${text} ${copy.inclVat}` : text;
}

/** The copy of `planPeopleText` (`settings.billing.planPrice`). */
export interface PlanPeopleCopy {
  peopleOne: string;
  peopleUpTo: string;
  peopleUnlimited: string;
}

/** Who a flat price is for: "Up to 6 people for one price". */
export function planPeopleText(plan: Pick<Billing.BillingPlan, 'maxMembers'>, copy: PlanPeopleCopy): string {
  const max = plan.maxMembers;
  if (!max || max <= 0) return copy.peopleUnlimited;
  return max === 1 ? copy.peopleOne : copy.peopleUpTo.replace('{count}', String(max));
}

/** The copy of `plansVatNote`. */
export interface PlansVatNoteCopy {
  mollie: { excludingVat: string };
  planPrice: { includingVat: string; excludingVatUnlessMarked: string };
}

/** The line under a list of plans on whether their prices include VAT. */
export function plansVatNote(plans: readonly Pick<PlanPriceTerms, 'priceIncludesVat'>[], copy: PlansVatNoteCopy): string {
  const including = plans.filter((plan) => plan.priceIncludesVat).length;
  if (including === 0) return copy.mollie.excludingVat;
  return including === plans.length ? copy.planPrice.includingVat : copy.planPrice.excludingVatUnlessMarked;
}

/** The copy of `planVatLabel` (`settings.billing`). */
export interface PlanVatLabelCopy {
  mollie: { vat: string; vatRate: string };
  planPrice: { vatIncluded: string; vatRateIncluded: string };
}

/** The label of the VAT line, with its rate once known: "VAT 21%", or "VAT 21% included in the price". */
export function planVatLabel(
  plan: Pick<PlanPriceTerms, 'priceIncludesVat'>,
  rateBps: number | undefined,
  language: string,
  copy: PlanVatLabelCopy,
  fill: (text: string, values: Record<string, string>) => string,
): string {
  const [vat, vatRate] = plan.priceIncludesVat
    ? [copy.planPrice.vatIncluded, copy.planPrice.vatRateIncluded]
    : [copy.mollie.vat, copy.mollie.vatRate];
  return rateBps === undefined ? vat : fill(vatRate, { rate: vatRateText(rateBps, language) });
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
      if (!vat.rateCountry) return fill(m.vatDomestic, { country });
      return preview.vatNumberStatus === 'invalid'
        ? m.vatNumberNotConfirmed
        : fill(m.vatDomestic, { country: countryName(vat.rateCountry, language) });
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
