// Client-safe text for the Change plan dialog (ADR BILL-021): the form's
// problems and the server's refusals, in the console's language. The rules
// are in ./plan-change.ts.

import { formatCents } from './billing-format';
import { fill } from './i18n';
import type { MollieBillingCopy } from './mollie-billing-copy';
import type { CompFormProblem, PaidChangeBlock, PaidFormProblem } from './plan-change';
import { MAX_SEAT_PRICE_CENTS, SEAT_PRICE_CURRENCY } from './seat-price';

type PlanDialogCopy = MollieBillingCopy['planDialog'];

/** Why the paid plan of the workspace can't be changed here. */
export function paidBlockMessage(copy: PlanDialogCopy, block: PaidChangeBlock): string {
  switch (block) {
    case 'not_paying':
      return copy.paidBlocked.notPaying;
    case 'past_due':
      return copy.paidBlocked.pastDue;
    case 'comped':
      return copy.paidBlocked.comped;
  }
}

/** What to tell staff about the paid change form. */
export function paidProblemMessage(
  copy: PlanDialogCopy,
  problem: PaidFormProblem,
  range: { min: number; max: number | null },
): string {
  const e = copy.errors;
  switch (problem) {
    case 'plan':
      return e.plan;
    case 'seats':
      return e.seats;
    case 'too_few_seats':
      return fill(e.tooFewSeats, { min: range.min });
    case 'too_many_seats':
      return fill(e.tooManySeats, { max: range.max ?? range.min });
    case 'price':
      return e.price;
    case 'price_too_high':
      return fill(e.priceTooHigh, { max: formatCents(MAX_SEAT_PRICE_CENTS, SEAT_PRICE_CURRENCY) });
    case 'unchanged':
      return e.unchanged;
  }
}

/** What to tell staff about the comp form. */
export function compProblemMessage(
  copy: PlanDialogCopy,
  problem: CompFormProblem,
  range: { min: number; max: number | null },
): string {
  const e = copy.errors;
  switch (problem) {
    case 'plan':
      return e.plan;
    case 'seats':
      return e.seats;
    case 'too_few_seats':
      return fill(e.tooFewSeats, { min: range.min });
    case 'too_many_seats':
      return fill(e.tooManySeats, { max: range.max ?? range.min });
    case 'until':
      return e.until;
  }
}

function seatRange(details: unknown): { min: number; max: number | null } | null {
  if (!details || typeof details !== 'object') return null;
  const { min, max } = details as { min?: unknown; max?: unknown };
  if (typeof min !== 'number') return null;
  return { min, max: typeof max === 'number' ? max : null };
}

/**
 * The server's refusal of a plan change (`/internal/billing`, its `code`),
 * in the console's language; `fallback` (the server's English message) for
 * a code this console doesn't know.
 */
export function planRefusalMessage(
  copy: PlanDialogCopy,
  refusal: { code: string; details?: unknown },
  fallback: string,
): string {
  const e = copy.errors;
  switch (refusal.code) {
    case 'NOT_PAYING':
      return copy.paidBlocked.notPaying;
    case 'PAST_DUE':
      return copy.paidBlocked.pastDue;
    case 'COMPED':
      return copy.paidBlocked.comped;
    case 'NOT_EUR':
      return e.notEur;
    case 'NO_PLAN':
    case 'FREE_PLAN':
    case 'PLAN_NOT_EUR':
      return e.planUnavailable;
    case 'SEATS': {
      const range = seatRange(refusal.details);
      if (!range) return fallback;
      return range.max === null
        ? fill(e.tooFewSeats, { min: range.min })
        : fill(e.seatRange, { min: range.min, max: range.max });
    }
    case 'PRICE':
      return fill(e.priceTooHigh, { max: formatCents(MAX_SEAT_PRICE_CENTS, SEAT_PRICE_CURRENCY) });
    case 'UNCHANGED':
      return e.unchanged;
    case 'NOT_FOUND':
      return e.notFound;
    default:
      return fallback;
  }
}
