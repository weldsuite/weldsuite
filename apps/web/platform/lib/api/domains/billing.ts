/**
 * Billing Domain Types
 *
 * Response types for the settings billing surfaces.
 *
 * The live billing surface runs on app-api `/api/billing/*` (and credit
 * topup checkout on `/api/credits/checkout`) through `useAppApiClient()` +
 * `@/hooks/queries/use-billing-queries`. Phone subscription pricing is
 * proxied by app-api from billing-worker so the browser never calls it.
 */

// ============================================================================
// Response Types (app-api `/api/billing/*` payloads, unwrapped from `{ data }`)
// ============================================================================

/** A plan change that waits for the period end (Mollie only). */
export interface BillingScheduledChange {
  planId: string;
  planName: string;
  seats: number;
  cycle: 'monthly' | 'yearly';
  /** The new plan has one price, so `seats` says nothing. */
  flatPrice?: boolean;
  effectiveAt: string;
}

/** An unpaid, past-due charge (Mollie only). `amount` is in cents. */
export interface BillingOutstanding {
  amount: number;
  currency: string;
  payUrl: string;
  since: string;
}

/**
 * A paid plan with no payment method to charge (Mollie only): every workspace
 * that moved from Global arrives without one. Present from
 * `BILLING_RENEWAL_NOTICE_DAYS` (14) before the renewal through the grace period.
 */
export interface BillingPaymentMethodRequired {
  /** Add one before this: the renewal, or the end of the grace period once it was refused. */
  dueAt: string;
  /** The renewal was refused for want of one: the plan runs on its grace period. */
  pastDue: boolean;
}

/** Fields only a Mollie-billed subscription carries (`billingProvider` in `/config.json`). */
export interface BillingMollieFields {
  provider?: 'mollie';
  /** Cents per cycle, before VAT, while a paid period runs. */
  pricePerCycle?: number;
  /** ISO 4217 code of `pricePerCycle`. */
  currency?: string;
  scheduledChange?: BillingScheduledChange | null;
  outstanding?: BillingOutstanding | null;
  paymentMethodRequired?: BillingPaymentMethodRequired | null;
}

/** What an order a private person places now comes with. ISO timestamps. */
export interface BillingConsumerOrder {
  /** The last day to withdraw from the contract. */
  withdrawUntil: string;
  /** When a trial started now ends and the first payment is taken. */
  trialEndsAt: string;
}

/** What goes back, in cents, VAT included. */
export interface BillingConsumerRefund {
  refund: number;
  currency: string;
}

export interface BillingConsumerWithdrawal extends BillingConsumerRefund {
  /** The last day to withdraw, ISO. */
  until: string;
}

/** A private person's rights around their plan (`rust/modules/core-billing/src/consumer.rs`). */
export interface BillingConsumer {
  order: BillingConsumerOrder;
  /** While they can still withdraw from the running contract, else null. */
  withdraw: BillingConsumerWithdrawal | null;
  /** While a yearly plan past its first year can stop on any day, else null. */
  endNow: BillingConsumerRefund | null;
}

export type BillingExtraKind = 'member' | 'storage100' | 'storage500';

/** One extra the plan offers. Prices in cents, VAT as in `priceIncludesVat`. */
export interface BillingExtraItem {
  kind: BillingExtraKind;
  /** Per month, for one. */
  price: number;
  max: number;
  quantity: number;
  /** How many there will be from `nextChargeAt` on, when that is fewer; else null. */
  scheduledQuantity: number | null;
  /** What one more costs today, for the rest of the month. */
  chargeNow: number;
  /** What each smaller quantity does: how many are left at once, and what goes back. */
  lower: { quantity: number; left: number; refund: number }[];
}

/** Extra members and storage on the plan (`rust/modules/core-billing/src/extras.rs`). */
export interface BillingExtras {
  currency: string;
  /** Whether the prices have VAT in them: a private plan's do, a business plan's don't. */
  includesVat: boolean;
  /** When they are billed next, and when fewer applies. */
  nextChargeAt: string;
  /** Why nothing can be added now. */
  unavailable: 'trial' | 'ending' | 'past_due' | null;
  items: BillingExtraItem[];
}

/** The answer of `POST /billing/extras`. */
export interface BillingExtraResult {
  quantity: number;
  scheduledQuantity: number | null;
  effectiveAt: string | null;
  charged: number;
  refund: number;
}

export interface BillingSubscriptionResponse extends BillingMollieFields {
  id: string;
  planId: string | null;
  planName: string;
  planSlug: string;
  status: string;
  cycle: 'monthly' | 'yearly';
  /** One price for the whole workspace: a single seat is billed and none can be bought. Absent from an older server. */
  flatPrice?: boolean;
  /** Whether `pricePerCycle` includes VAT. Absent from an older server. */
  priceIncludesVat?: boolean;
  purchasedSeats: number;
  usedSeats: number;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /**
   * Post-trial paywall fields — the 14-day trial (or subscription) ended
   * without a payment method on file. `isLocked` is the single source of
   * truth for whether the app should render the full-screen paywall
   * (see `WorkspaceLockGate`); the workspace + all its data is permanently
   * deleted on `scheduledDeletionAt` unless a payment method is added.
   */
  paidPlanRequired: boolean;
  trialExpiredAt: string | null;
  scheduledDeletionAt: string | null;
  isLocked: boolean;
  /**
   * True while the workspace has no plan yet and has to start its free trial
   * (a card through Mollie, `POST /billing/trial`). While true `isLocked` is
   * false, `planId` is null (ignore `planName`/`planSlug`, they read "Free")
   * and `scheduledDeletionAt` is when the workspace is deleted if no trial
   * starts. Absent from an older server.
   */
  trialAvailable?: boolean;
  /** `personal` for a private person's workspace, null for work. Absent from an older server. */
  audience?: string | null;
  /** Private by `audience` or by the plan it is on. Absent from an older server. */
  isPersonal?: boolean;
  /** Null for work. Absent from an older server. */
  consumer?: BillingConsumer | null;
  /** Null where the plan offers none. Absent from an older server. */
  extras?: BillingExtras | null;
  /** Length of the trial in days (14). Absent from an older server. */
  trialDays?: number;
  /** When the trial ends and the first charge happens while `status === 'trialing'`, else null. */
  trialEndsAt?: string | null;
}

/**
 * Stripe phone-number subscription cost row for the billing page.
 * Served by app-api `GET /billing/phone-subscription` (proxied from
 * billing-worker).
 */
export interface PhoneSubscriptionResponse {
  exists: boolean;
  subscriptionId?: string;
  status?: string;
  items?: Array<{
    id: string;
    priceId: string;
    quantity: number;
    amount: number;
    currency: string;
    interval: string;
  }>;
  totalMonthly?: number;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
}

/**
 * A saved Stripe payment method. There is no local mirror table — this is
 * mapped straight off the Stripe API by app-api's `GET /billing/payment-methods`.
 *
 * `type` is one of `card` or `sepa_debit`; iDEAL and Bancontact are collected
 * as redirect methods but Stripe saves the resulting mandate as `sepa_debit`,
 * so they never appear as their own type here.
 */
export interface BillingPaymentMethodResponse {
  id: string;
  type: string;
  /** Card networks only (`visa`, `mastercard`, …); null for SEPA. */
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  country: string | null;
  /** SEPA only — the issuing bank code. */
  bankCode: string | null;
  holderName: string | null;
  /** Mollie: a display label such as `NL•• •••• 1234` for a SEPA mandate. */
  label?: string | null;
  /** Stripe's own default, resolved subscription-first. Exactly one is true. */
  isDefault: boolean;
  createdAt: string | null;
}

export interface BillingInvoiceResponse {
  id: string;
  number: string | null;
  amount: number;
  currency: string;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  pdfUrl: string | null;
  hostedUrl: string | null;
  createdAt: string | null;
  taxAmount: number;
  subtotalAmount: number;
  customerCountry: string | null;
  customerTaxExempt: string | null;
}

/** How a charge's VAT is worked out (ADR BILL-014, decision 6). */
export type BillingVatTreatment = 'domestic' | 'reverse_charge' | 'oss' | 'outside_eu';

/**
 * `GET /billing/vat` (Mollie only): the billing details the next checkout
 * uses and the VAT they lead to, VIES asked about the VAT number.
 */
export interface BillingVatPreview {
  /** Fields a checkout still refuses without (`BILLING_DETAILS_REQUIRED`); empty when complete. */
  missing: string[];
  /** ISO 3166-1 alpha-2 of the billing address. */
  country: string | null;
  vatNumber: string | null;
  /** `invalid`: VIES rejected it, it is of another country, or VIES could not be asked. */
  vatNumberStatus: 'none' | 'valid' | 'invalid';
  /** Null until the billing details are complete. */
  /** `rateCountry`: whose VAT is charged, when it isn't that of the customer's `country`. */
  vat: { treatment: BillingVatTreatment; rateBps: number; country: string; rateCountry?: string } | null;
}

/** `GET /billing/vat?country=&vatNumber=`: the VAT of billing details not saved yet. */
export interface BillingVatQuestion {
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** Empty when there is none, or it isn't complete yet. */
  vatNumber: string;
}

/** `GET /billing/checkout/:id`: how a Mollie billing checkout (`bpy_…`) ended. */
export interface BillingCheckoutStatusResponse {
  id: string;
  status: 'paid' | 'pending' | 'canceled' | 'expired' | 'failed' | 'unknown';
  purpose: 'checkout' | 'change' | 'mandate' | 'pay_link' | 'trial';
}

/** What `POST /billing/checkout` answers: a redirect, or a change made in place (Mollie). */
export interface BillingCheckoutResult {
  url?: string;
  success?: boolean;
  /** The change takes effect at the period end. */
  scheduled?: boolean;
  effectiveAt?: string;
  paymentRequired?: boolean;
  paymentUrl?: string | null;
}

/** Body of `POST /billing/trial` (needs `billing:manage`). */
export interface BillingTrialRequest {
  planId: string;
  /** At least 1. */
  seats: number;
  cycle: 'monthly' | 'yearly';
  /** `card` is charged nothing; `bank` (iDEAL or Bancontact) pays EUR 0.02, taken off the first charge. */
  method: 'card' | 'bank';
  /** Where Mollie returns to, with `?checkout=<id>`; the billing page when absent. */
  successUrl?: string;
  cancelUrl?: string;
}

/** What `POST /billing/free` answers: the plan the workspace is on now. */
export interface BillingFreeResult {
  planId: string;
}

/** What `POST /billing/free/code` needs: a mobile number, and the country of one without its calling code. */
export interface BillingFreeCodeRequest {
  number: string;
  country: string;
}

/** What `POST /billing/trial` answers: Mollie's hosted checkout to redirect the browser to. */
export interface BillingTrialResult {
  url: string;
}
