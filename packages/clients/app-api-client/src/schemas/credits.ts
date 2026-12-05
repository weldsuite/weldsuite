/**
 * Credit topup checkout — shared Zod 4 contract for
 * `POST /api/credits/checkout` (app-api → billing-worker proxy).
 *
 * `successUrl` / `cancelUrl` must be https (or http localhost) origins that
 * match the platform SPA origins allowed by app-api CORS. Rejecting other
 * origins prevents open-redirect / phishing via Stripe Checkout callbacks.
 */

import { z } from 'zod';

/**
 * Keep in sync with `PLATFORM_CHECKOUT_ORIGINS` in
 * `rust/modules/core-platform/src/groups/credits.rs` (platform SPA origins only).
 * Global's `.org` hosts stay while they answer as aliases of the EU install.
 */
export const PLATFORM_CHECKOUT_ORIGINS = [
  'https://app.weldsuite.eu',
  'https://app.test.weldsuite.eu',
  'https://app.weldsuite.org',
  'https://app-test.weldsuite.org',
  'https://app-preview.weldsuite.org',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:5173',
] as const;

/** True when `urlString` is a valid absolute URL on an allowed platform origin. */
export function isAllowedPlatformCheckoutUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    if (url.protocol === 'http:') {
      if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return false;
    } else if (url.protocol !== 'https:') {
      return false;
    }
    return (PLATFORM_CHECKOUT_ORIGINS as readonly string[]).includes(url.origin);
  } catch {
    return false;
  }
}

const platformCheckoutUrlSchema = z
  .string()
  .url()
  .refine(isAllowedPlatformCheckoutUrl, {
    message:
      'URL must use an allowed platform origin (app.weldsuite.eu or local Vite ports)',
  });

/**
 * A top-up buys an amount of credits, a cent each before VAT, the same for
 * everyone (ADR BILL-016). Keep in sync with `MIN_TOP_UP`, `MAX_TOP_UP` and
 * `TOKEN_CENTS` in `rust/modules/core-platform/src/topup/mod.rs`.
 */
export const TOP_UP_MIN_CREDITS = 1_000;
export const TOP_UP_MAX_CREDITS = 1_000_000;
export const CREDIT_PRICE_CENTS = 1;
/** The amounts the platform offers as shortcuts into the amount field. */
export const TOP_UP_PRESETS = [1_000, 5_000, 10_000] as const;

/** What `credits` cost before VAT, in cents. */
export function topUpPriceCents(credits: number): number {
  return credits * CREDIT_PRICE_CENTS;
}

/** A whole number of credits a top-up can buy. */
export function isTopUpAmount(credits: number | undefined): credits is number {
  return (
    credits !== undefined &&
    Number.isInteger(credits) &&
    credits >= TOP_UP_MIN_CREDITS &&
    credits <= TOP_UP_MAX_CREDITS
  );
}

export const creditTopupCheckoutSchema = z.object({
  /** The credits to buy. */
  amount: z.number().int().min(TOP_UP_MIN_CREDITS).max(TOP_UP_MAX_CREDITS),
  successUrl: platformCheckoutUrlSchema.optional(),
  cancelUrl: platformCheckoutUrlSchema.optional(),
});

export type CreditTopupCheckoutInput = z.infer<typeof creditTopupCheckoutSchema>;

// ============================================================================
// Answers of the wallet reads (`{ success, data }`, api-worker's envelope)
// ============================================================================

/** `GET /api/credits/balance`. */
export const creditBalanceSchema = z.object({
  currentBalance: z.number(),
  planCredits: z.number(),
  /** The plan tokens left this period: spent first, expire at the next grant (ADR BILL-018). */
  planTokens: z.number().optional(),
  /** The bought tokens: never expire, and alone pay for purchases (ADR BILL-018). */
  boughtTokens: z.number().optional(),
  subscribedCredits: z.number(),
  monthlyAllocation: z.number(),
  rolledOverCredits: z.number(),
  periodStart: z.string(),
  periodEnd: z.string(),
  daysRemaining: z.number(),
  usagePercentage: z.number(),
  isLow: z.boolean(),
  isExhausted: z.boolean(),
});

export type CreditBalance = z.infer<typeof creditBalanceSchema>;

/** A row of `GET /api/credits/transactions` (paged by `page`/`pageSize`). */
export const creditTransactionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  type: z.string(),
  amount: z.number(),
  balanceAfter: z.number(),
  serviceType: z.string().nullable(),
  referenceId: z.string().nullable(),
  referenceType: z.string().nullable(),
  idempotencyKey: z.string().nullable(),
  stripePaymentIntentId: z.string().nullable(),
  stripeCheckoutSessionId: z.string().nullable(),
  /** `numeric(10,2)`, as Postgres writes it (`"12.50"`). */
  amountPaid: z.string().nullable(),
  currency: z.string().nullable(),
  description: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  userId: z.string().nullable(),
  createdAt: z.string(),
});

export type CreditTransaction = z.infer<typeof creditTransactionSchema>;

/** `POST /api/credits/check`. */
export const creditAvailabilitySchema = z.object({
  available: z.boolean(),
  currentBalance: z.number(),
  required: z.number(),
  shortfall: z.number(),
  message: z.string().optional(),
});

/** A package of `GET /api/credits/packages`. */
export const creditPackageSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  credits: z.number(),
  price: z.number(),
  currency: z.string(),
  stripePriceId: z.string().nullable(),
  isPopular: z.boolean(),
});

/** `GET /api/credits/rates`: the defaults, overridden by the plan's `creditRates`. */
export const creditRatesSchema = z
  .object({
    aiTokens: z.number(),
    parcelLabel: z.number(),
    meetingBotMinute: z.number(),
    callTranscriptionMinute: z.number(),
    voipCallMinute: z.number(),
    transcriptionProvider: z.enum(['assemblyai', 'openai']),
    hunterEmailFinder: z.number(),
    hunterEmailVerifier: z.number(),
    hunterDomainSearch: z.number(),
  })
  .passthrough();

/** `GET /api/credits/usage`: this period's consumption by service. */
export const creditUsageSchema = z.object({
  periodStart: z.string(),
  periodEnd: z.string(),
  totalAllocated: z.number(),
  totalConsumed: z.number(),
  totalRemaining: z.number(),
  byService: z.record(z.string(), z.object({ credits: z.number(), count: z.number() })),
});

/** `GET /api/credits/subscription`. */
export const subscriptionCreditsSchema = z.object({
  planCredits: z.number(),
  subscribedCredits: z.number(),
  totalMonthly: z.number(),
  stripeItemId: z.string().nullable().optional(),
  stripePriceId: z.string().nullable().optional(),
});

/** `POST /api/credits/checkout`: the hosted checkout page (Stripe on Global, Mollie on the Kubernetes editions). */
export const creditCheckoutSessionSchema = z.object({ url: z.string() });

/**
 * `GET /api/credits/checkout/:id` (Kubernetes editions, Mollie): how a
 * checkout ended, for the page Mollie returns to with `?checkout=<id>`.
 * `unknown` when the server no longer knows the checkout and it granted
 * nothing (yet).
 */
export const creditCheckoutStatusSchema = z.object({
  id: z.string(),
  status: z.enum(['paid', 'pending', 'canceled', 'expired', 'failed', 'unknown']),
  credits: z.number().nullable(),
});

export type CreditCheckoutStatus = z.infer<typeof creditCheckoutStatusSchema>;

// ============================================================================
// Auto top-up (ADR BILL-018): `GET` and `PUT /api/credits/auto-top-up`
// ============================================================================

/**
 * An auto top-up buys credits when the balance drops below this many. Keep in
 * sync with the auto top-up bounds in
 * `rust/modules/core-platform/src/groups/credits.rs`.
 */
export const AUTO_TOP_UP_THRESHOLD_MIN = 1;
export const AUTO_TOP_UP_THRESHOLD_MAX = 1_000_000;

/** A whole number of credits an auto top-up can be set to start below. */
export function isAutoTopUpThreshold(credits: number | undefined): credits is number {
  return (
    credits !== undefined &&
    Number.isInteger(credits) &&
    credits >= AUTO_TOP_UP_THRESHOLD_MIN &&
    credits <= AUTO_TOP_UP_THRESHOLD_MAX
  );
}

/**
 * The wallet's auto top-up. It runs on the plan's Mollie payment method, at
 * most once a day, and a failed charge turns it off.
 */
export const autoTopUpSettingsSchema = z.object({
  /** Plans are billed through Mollie, so auto top-ups can run on this install. */
  available: z.boolean(),
  /** A payment method (a Mollie mandate) is on file to charge. */
  paymentMethod: z.boolean(),
  enabled: z.boolean(),
  /** Top up when the balance drops below this many credits. */
  threshold: z.number(),
  /** The credits each auto top-up buys, priced like a top-up. */
  amount: z.number(),
  /** When the last auto top-up started (ISO). */
  lastTopUpAt: z.string().nullable(),
  /** When a failed charge turned it off (ISO); cleared when it is turned on again. */
  failedAt: z.string().nullable(),
});

export type AutoTopUpSettings = z.infer<typeof autoTopUpSettingsSchema>;

/** `PUT /api/credits/auto-top-up`. */
export const autoTopUpUpdateSchema = z.strictObject({
  enabled: z.boolean(),
  threshold: z.number().int().min(AUTO_TOP_UP_THRESHOLD_MIN).max(AUTO_TOP_UP_THRESHOLD_MAX),
  amount: z.number().int().min(TOP_UP_MIN_CREDITS).max(TOP_UP_MAX_CREDITS),
});

export type AutoTopUpUpdate = z.infer<typeof autoTopUpUpdateSchema>;
