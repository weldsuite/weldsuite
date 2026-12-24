// Client-safe rules for the Change plan dialog (ADR BILL-021): what the
// console offers a workspace, and what the form may send. The server applies
// the same rules again (rust/modules/core-billing/src/staff.rs,
// rust/bins/weldsuite/src/admin_billing.rs), behind `/internal/billing`.
//
// - **Paid plan:** a workspace paying for its plan through Mollie moves to a
//   plan, seat count and seat price of staff's choosing now; the price is
//   charged from the next renewal. The billing cycle stays.
// - **Comp:** any workspace gets a plan free of charge (ADR BILL-011), until a
//   date or open-ended. A workspace paying through Mollie keeps its paid plan
//   and seats under a comp (renewals charge nothing until it ends), so it is
//   comped without a plan or seats. Paying means a payment method on Mollie:
//   a workspace that moved from Global renews there without one until its
//   billing owners add it, and a comp with a plan drops that renewal.

import { parseMajorUnitsToCents } from './billing-format';
import type { MollieBillingAccount, PlanOption, WorkspaceBilling } from './billing-types';
import { MAX_SEAT_PRICE_CENTS, SEAT_PRICE_CURRENCY, canAdjustSeatPrice, isFreeSlug, listSeatPrice } from './seat-price';

/** Why a paid plan change isn't offered, or null when it is. */
export type PaidChangeBlock = 'not_paying' | 'past_due' | 'comped';

export interface PlanChangeOffer {
  /** Null when a paid plan change can be made. */
  paidBlock: PaidChangeBlock | null;
  /** The workspace pays through Mollie: a comp keeps its plan and seats. */
  payingThroughMollie: boolean;
  /** It renews on Mollie without a payment method: a comp drops that renewal. */
  dropsRenewal: boolean;
  /** A comp is in force (and may be ended). */
  comped: boolean;
}

/** Whether a comp is in force at `now`: granted, and not past its end. */
export function compActive(billing: Pick<WorkspaceBilling, 'comp'>, now: Date): boolean {
  if (!billing.comp) return false;
  return billing.comp.endsAt === null || new Date(billing.comp.endsAt) > now;
}

/** What the dialog offers the workspace. */
export function planChangeOffer(
  billing: WorkspaceBilling,
  account: MollieBillingAccount | null,
  now: Date,
): PlanChangeOffer {
  const comped = compActive(billing, now);
  const renews = account !== null && account.nextChargeAt !== null;
  const payingThroughMollie = renews && hasPaymentMethod(account);
  let paidBlock: PaidChangeBlock | null = null;
  if (!account || !canAdjustSeatPrice(account, billing, now)) paidBlock = 'not_paying';
  else if (account.pastDue) paidBlock = 'past_due';
  else if (comped) paidBlock = 'comped';
  return { paidBlock, payingThroughMollie, dropsRenewal: renews && !payingThroughMollie, comped };
}

/** A Mollie customer and mandate that renewals can charge. */
function hasPaymentMethod(account: MollieBillingAccount | null): boolean {
  return account?.customerId != null && account.mandateId != null;
}

/** The plans a paid change may move to: every plan but Free, in EUR. */
export function paidPlanOptions(plans: PlanOption[], currentPlanId: string | null): PlanOption[] {
  return plans.filter(
    (plan) =>
      !isFreeSlug(plan.slug) &&
      plan.currency.toUpperCase() === SEAT_PRICE_CURRENCY &&
      (plan.isActive || plan.id === currentPlanId),
  );
}

/** The plans a comp may grant: every active plan but Free, and the current one. */
export function compPlanOptions(plans: PlanOption[], currentPlanId: string | null): PlanOption[] {
  return plans.filter((plan) => !isFreeSlug(plan.slug) && (plan.isActive || plan.id === currentPlanId));
}

export type PaidFormProblem = 'plan' | 'seats' | 'too_few_seats' | 'too_many_seats' | 'price' | 'price_too_high' | 'unchanged';

export interface PaidFormInput {
  planId: string;
  seats: string;
  price: string;
  /** Members and open invitations the seats must cover. */
  inUse: number;
}

export interface PaidFormState {
  /** The first problem, or null when the form may be sent. */
  problem: PaidFormProblem | null;
  plan: PlanOption | null;
  seats: number | null;
  /** The typed price in cents, or null when it can't be read. */
  cents: number | null;
  /** The plan's list price per seat for the workspace's cycle, in cents. */
  listPrice: number | null;
  /** seats × price, or the price itself on a flat price, in cents, when both are read. */
  total: number | null;
  /** The cap on the chosen plan's seats, if any. */
  maxSeats: number | null;
  minSeats: number;
}

/** "5" → 5; anything but a whole number above zero → null. */
export function parseSeats(input: string): number | null {
  const text = input.trim();
  if (!/^\d{1,6}$/.test(text)) return null;
  const seats = Number(text);
  return seats > 0 ? seats : null;
}

/** The paid change form, read: the chosen plan, numbers, totals and the first problem. */
export function paidFormState(
  input: PaidFormInput,
  context: { plans: PlanOption[]; billing: WorkspaceBilling; account: MollieBillingAccount },
): PaidFormState {
  const plan = context.plans.find((p) => p.id === input.planId) ?? null;
  const seats = parseSeats(input.seats);
  const cents = parseMajorUnitsToCents(input.price);
  const listPrice = listSeatPrice(plan, context.billing.subscriptionCycle);
  const maxSeats = plan?.maxUsers && plan.maxUsers > 0 ? plan.maxUsers : null;
  const minSeats = Math.max(1, input.inUse);
  // A flat price bills one seat, whatever number of people it lets in.
  const billed = plan?.flatPrice && seats !== null ? 1 : seats;
  const total = billed !== null && cents !== null ? billed * cents : null;

  let problem: PaidFormProblem | null = null;
  if (!plan || isFreeSlug(plan.slug)) problem = 'plan';
  else if (seats === null) problem = 'seats';
  else if (seats < minSeats) problem = 'too_few_seats';
  else if (maxSeats !== null && seats > maxSeats) problem = 'too_many_seats';
  else if (cents === null) problem = 'price';
  else if (cents > MAX_SEAT_PRICE_CENTS) problem = 'price_too_high';
  else if (
    plan.id === context.billing.planId &&
    seats === context.billing.purchasedSeats &&
    cents === context.account.unitAmount
  ) {
    problem = 'unchanged';
  }
  return { problem, plan, seats, cents, listPrice, total, maxSeats, minSeats };
}

export type CompFormProblem = 'plan' | 'seats' | 'too_few_seats' | 'too_many_seats' | 'until';

/** "2027-06-30" → that date, when it is a real calendar date after `now`'s day; else null. */
export function parseUntil(input: string, now: Date): string | null {
  const text = input.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const date = new Date(`${text}T23:59:59.999Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) return null;
  return date > now ? text : null;
}

/**
 * The first problem of a comp form, or null. A workspace paying through
 * Mollie sends no plan or seats (`withPlan` false).
 */
export function compFormProblem(
  input: { planId: string; seats: string; until: string; inUse: number; withPlan: boolean },
  plans: PlanOption[],
  now: Date,
): CompFormProblem | null {
  if (input.withPlan) {
    const plan = plans.find((p) => p.id === input.planId);
    if (!plan || isFreeSlug(plan.slug)) return 'plan';
    const seats = parseSeats(input.seats);
    if (seats === null) return 'seats';
    if (seats < Math.max(1, input.inUse)) return 'too_few_seats';
    if (plan.maxUsers && plan.maxUsers > 0 && seats > plan.maxUsers) return 'too_many_seats';
  }
  if (input.until.trim() !== '' && parseUntil(input.until, now) === null) return 'until';
  return null;
}

/** A field of the Change plan form that a problem is shown under. */
export type PlanFormField = 'seats' | 'price' | 'until';

/** The field a problem belongs to, to show it under and focus; null for the plan or the form as a whole. */
export function problemField(problem: PaidFormProblem | CompFormProblem | null): PlanFormField | null {
  switch (problem) {
    case 'seats':
    case 'too_few_seats':
    case 'too_many_seats':
      return 'seats';
    case 'price':
    case 'price_too_high':
      return 'price';
    case 'until':
      return 'until';
    default:
      return null;
  }
}
