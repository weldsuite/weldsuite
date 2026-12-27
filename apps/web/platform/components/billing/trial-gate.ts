/**
 * Decision logic of the free-trial gate (`StartTrialGate`): which plans it
 * offers, the defaults, what the first charge is and when, and which screen
 * the gate shows. Pure, so it is tested without rendering.
 */
import { isFreeSlug, yearlyPriceOf } from '@/components/settings/plan-features';
import { billedSeats } from '@/components/settings/plan-pricing';
import type { BillingCheckoutStatusResponse, BillingSubscriptionResponse } from '@/lib/api/domains/billing';
import type { Billing } from '@/lib/api/types/apps/billing.types';

export type TrialCycle = 'monthly' | 'yearly';

/** How the trial is started: a card, or iDEAL or Bancontact. */
export type TrialMethod = 'card' | 'bank';

/**
 * What starting the trial costs today, in cents. iDEAL and Bancontact can't
 * confirm an account without a payment: `VERIFICATION_CENTS` in
 * `rust/modules/core-billing/src/trial.rs`, taken off the first charge.
 */
export function trialDueToday(method: TrialMethod): number {
  return method === 'bank' ? 2 : 0;
}

/** Plan preselected in the gate. */
export const DEFAULT_TRIAL_PLAN_SLUG = 'business';

/** The free plan of private people. */
const PERSONAL_FREE_SLUG = 'personal-free';

/** The trial lasts this long when the server does not say. */
export const DEFAULT_TRIAL_DAYS = 14;

/** Seconds the "starting your trial" screen waits for the webhook before it offers a manual check. */
export const TRIAL_START_WAIT_MS = 60_000;

/**
 * The plans a new workspace can start a trial of: paid plans with a price.
 * Never Free, and never a plan on request or sold through sales (Enterprise).
 */
export function trialPlanOptions(plans: readonly Billing.BillingPlan[] | undefined): Billing.BillingPlan[] {
  return (plans ?? [])
    .filter(
      (plan) =>
        plan.isActive !== false &&
        !isFreeSlug(plan.slug) &&
        !plan.requiresContact &&
        !plan.priceOnRequest &&
        plan.name.toLowerCase() !== 'enterprise' &&
        plan.monthlyPrice > 0,
    )
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Whether the gate offers to start on Free instead of a trial: only a private
 * person's, and only while the server lists their free plan (it does so for a
 * workspace that can start on it).
 */
export function canStartFree(
  subscription: Pick<BillingSubscriptionResponse, 'audience'>,
  plans: readonly Billing.BillingPlan[] | undefined,
): boolean {
  return (
    subscription.audience === 'personal' &&
    (plans ?? []).some((plan) => plan.slug === PERSONAL_FREE_SLUG && plan.isActive !== false)
  );
}

/** Business when offered, else the first option. */
export function defaultTrialPlan(options: readonly Billing.BillingPlan[]): Billing.BillingPlan | null {
  return options.find((plan) => plan.slug === DEFAULT_TRIAL_PLAN_SLUG) ?? options[0] ?? null;
}

/**
 * The plan to offer when someone wants more seats than their plan has: the
 * first other option, in the order shown, with room for that many.
 */
export function trialPlanWithRoom(
  options: readonly Billing.BillingPlan[],
  current: Pick<Billing.BillingPlan, 'id'> | null,
  seats: number,
): Billing.BillingPlan | null {
  return options.find((plan) => plan.id !== current?.id && (!plan.maxMembers || plan.maxMembers >= seats)) ?? null;
}

/**
 * The plan a locked workspace pays for: Business when offered, else the plan
 * it was on (a personal workspace is never offered Business), else the first
 * with room for its members.
 */
export function lockoutPlan(
  plans: readonly Billing.BillingPlan[] | undefined,
  currentPlanId: string | null | undefined,
  usedSeats: number,
): Billing.BillingPlan | null {
  const business = plans?.find((plan) => plan.slug === DEFAULT_TRIAL_PLAN_SLUG);
  if (business) return business;
  const options = trialPlanOptions(plans);
  return options.find((plan) => plan.id === currentPlanId) ?? trialPlanWithRoom(options, null, usedSeats);
}

/** Seats the gate starts with: the members already in the workspace, at least 1, within the plan's maximum. */
export function defaultTrialSeats(usedSeats: number | undefined, plan: Pick<Billing.BillingPlan, 'maxMembers'> | null): number {
  const wanted = Math.max(usedSeats ?? 1, 1);
  return plan?.maxMembers ? Math.min(wanted, plan.maxMembers) : wanted;
}

/** Price per seat per cycle, or of the whole workspace on a flat price, in cents. */
export function trialSeatPrice(plan: Pick<Billing.BillingPlan, 'monthlyPrice' | 'yearlyPrice'>, cycle: TrialCycle): number {
  return cycle === 'yearly' ? yearlyPriceOf(plan) : plan.monthlyPrice;
}

/** What the payment method is charged when the trial ends, in cents: before VAT, unless the plan's price includes it. */
export function trialFirstCharge(
  plan: Pick<Billing.BillingPlan, 'monthlyPrice' | 'yearlyPrice' | 'flatPrice'>,
  seats: number,
  cycle: TrialCycle,
): number {
  return trialSeatPrice(plan, cycle) * billedSeats(plan, Math.max(seats, 0));
}

/** The day the trial ends and the payment method is charged. */
export function trialChargeDate(from: Date, trialDays: number | undefined): Date {
  const end = new Date(from);
  end.setDate(end.getDate() + (trialDays && trialDays > 0 ? trialDays : DEFAULT_TRIAL_DAYS));
  return end;
}

/**
 * Days before the trial ends that the billing owners are emailed what will be
 * charged and when: `REMINDER_DAYS` in `rust/modules/core-billing/src/trial.rs`.
 */
export const TRIAL_REMINDER_DAYS = 7;

/**
 * The day the reminder email goes out, or `null` when the trial is too short
 * to have one (it would fall on or before the day the trial starts).
 */
export function trialReminderDate(chargeDate: Date, trialDays: number | undefined): Date | null {
  const days = trialDays && trialDays > 0 ? trialDays : DEFAULT_TRIAL_DAYS;
  if (days <= TRIAL_REMINDER_DAYS) return null;
  const reminder = new Date(chargeDate);
  reminder.setDate(reminder.getDate() - TRIAL_REMINDER_DAYS);
  return reminder;
}

/** How the Mollie return (`?checkout=`) the person came back with ended, as far as known. */
export type TrialReturn = { checkoutId: string } | null;

export type TrialGateView =
  /** No gate: the app renders. */
  | 'none'
  /** Pick a plan and add a card. */
  | 'choose'
  /** Back from Mollie: waiting for the webhook to start the trial. */
  | 'starting'
  /** Waiting longer than expected. */
  | 'slow'
  /** The card step failed, expired or was cancelled. */
  | 'failed'
  /** The person cannot manage billing. */
  | 'ask-owner';

const ENDED_WITHOUT_TRIAL = new Set<BillingCheckoutStatusResponse['status']>(['failed', 'canceled', 'expired']);

/** Whether the checkout answered a card step that did not complete. */
export function checkoutEndedWithoutTrial(status: BillingCheckoutStatusResponse['status'] | null | undefined): boolean {
  return !!status && ENDED_WITHOUT_TRIAL.has(status);
}

/**
 * The screen of the gate. The gate only exists while the workspace still has
 * to start its trial (`trialAvailable`); a trial that started (status
 * `trialing`) or a workspace on a plan renders the app.
 */
export function resolveTrialGateView(input: {
  subscription: Pick<BillingSubscriptionResponse, 'trialAvailable'> | null | undefined;
  canManageBilling: boolean;
  trialReturn: TrialReturn;
  checkoutStatus: BillingCheckoutStatusResponse['status'] | null | undefined;
  /** The wait for the webhook ran out. */
  waitedTooLong: boolean;
}): TrialGateView {
  if (input.subscription?.trialAvailable !== true) return 'none';
  if (input.trialReturn) {
    if (checkoutEndedWithoutTrial(input.checkoutStatus)) return 'failed';
    return input.waitedTooLong ? 'slow' : 'starting';
  }
  return input.canManageBilling ? 'choose' : 'ask-owner';
}
