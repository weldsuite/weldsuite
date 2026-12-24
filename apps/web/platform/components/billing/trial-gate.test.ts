import { describe, expect, it } from 'vitest';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import {
  checkoutEndedWithoutTrial,
  defaultTrialPlan,
  defaultTrialSeats,
  lockoutPlan,
  resolveTrialGateView,
  trialChargeDate,
  trialFirstCharge,
  trialPlanOptions,
  trialPlanWithRoom,
  trialReminderDate,
  trialSeatPrice,
} from './trial-gate';

function plan(overrides: Partial<Billing.BillingPlan>): Billing.BillingPlan {
  return {
    id: `plan_${overrides.slug ?? 'x'}`,
    name: 'Plan',
    slug: 'plan',
    monthlyPrice: 1000,
    isPerSeatPricing: true,
    emailsPerMonth: 0,
    aiCreditsPerMonth: 0,
    isActive: true,
    displayOrder: 0,
    highlighted: false,
    requiresContact: false,
    ...overrides,
  } as Billing.BillingPlan;
}

const free = plan({ slug: 'free', name: 'Free', monthlyPrice: 0, displayOrder: 0 });
const starter = plan({ slug: 'starter', name: 'Starter', monthlyPrice: 1200, yearlyPrice: 12000, displayOrder: 1 });
const business = plan({ slug: 'business', name: 'Business', monthlyPrice: 2900, displayOrder: 2 });
const enterprise = plan({ slug: 'enterprise', name: 'Enterprise', monthlyPrice: 0, requiresContact: true, displayOrder: 3 });
const onRequest = plan({ slug: 'scale', name: 'Scale', monthlyPrice: 0, priceOnRequest: true, displayOrder: 4 });

describe('trialPlanOptions', () => {
  it('offers paid plans with a price, never Free, on-request or Enterprise', () => {
    const options = trialPlanOptions([enterprise, business, free, onRequest, starter]);
    expect(options.map((p) => p.slug)).toEqual(['starter', 'business']);
  });

  it('skips inactive plans and tolerates no plans', () => {
    expect(trialPlanOptions([plan({ slug: 'old', isActive: false })])).toEqual([]);
    expect(trialPlanOptions(undefined)).toEqual([]);
  });
});

describe('trialPlanWithRoom', () => {
  const small = plan({ slug: 'starter', maxMembers: 10, displayOrder: 1 });
  const medium = plan({ slug: 'team', maxMembers: 25, displayOrder: 2 });
  const unlimited = plan({ slug: 'business', displayOrder: 3 });

  it('offers the first other plan with room for the seats', () => {
    expect(trialPlanWithRoom([small, medium, unlimited], small, 11)?.slug).toBe('team');
    expect(trialPlanWithRoom([small, medium, unlimited], small, 30)?.slug).toBe('business');
  });

  it('never offers the plan itself, and offers nothing when no plan has room', () => {
    expect(trialPlanWithRoom([small, medium], medium, 26)).toBeNull();
    expect(trialPlanWithRoom([small], small, 11)).toBeNull();
  });
});

describe('defaultTrialPlan', () => {
  it('preselects Business by slug', () => {
    expect(defaultTrialPlan([starter, business])?.slug).toBe('business');
  });

  it('falls back to the first option, or none', () => {
    expect(defaultTrialPlan([starter])?.slug).toBe('starter');
    expect(defaultTrialPlan([])).toBeNull();
  });
});

describe('defaultTrialSeats', () => {
  it('is the members so far, at least 1', () => {
    expect(defaultTrialSeats(4, null)).toBe(4);
    expect(defaultTrialSeats(0, null)).toBe(1);
    expect(defaultTrialSeats(undefined, null)).toBe(1);
  });

  it('stays within the plan maximum', () => {
    expect(defaultTrialSeats(12, { maxMembers: 10 })).toBe(10);
    expect(defaultTrialSeats(3, { maxMembers: 10 })).toBe(3);
  });
});

describe('trial charge', () => {
  it('prices a seat per cycle, a missing yearly price being twelve months', () => {
    expect(trialSeatPrice(starter, 'monthly')).toBe(1200);
    expect(trialSeatPrice(starter, 'yearly')).toBe(12000);
    expect(trialSeatPrice(business, 'yearly')).toBe(2900 * 12);
  });

  it('multiplies by the seats', () => {
    expect(trialFirstCharge(starter, 3, 'monthly')).toBe(3600);
    expect(trialFirstCharge(starter, 3, 'yearly')).toBe(36000);
    expect(trialFirstCharge(starter, 0, 'monthly')).toBe(0);
  });

  it('is charged trialDays after now, 14 when the server does not say', () => {
    const from = new Date(2026, 11, 10, 12);
    expect(trialChargeDate(from, 14).getDate()).toBe(24);
    expect(trialChargeDate(from, undefined).getDate()).toBe(24);
    expect(trialChargeDate(from, 7).getDate()).toBe(17);
    expect(from.getDate()).toBe(10);
  });
});

describe('trialReminderDate', () => {
  it('is seven days before the charge, as the backend sends it', () => {
    const charge = new Date(2026, 11, 24);
    expect(trialReminderDate(charge, 14)?.getDate()).toBe(17);
    expect(trialReminderDate(charge, undefined)?.getDate()).toBe(17);
    expect(charge.getDate()).toBe(24);
  });

  it('is null for a trial of seven days or less', () => {
    expect(trialReminderDate(new Date(2026, 11, 24), 7)).toBeNull();
    expect(trialReminderDate(new Date(2026, 11, 24), 3)).toBeNull();
  });
});

describe('checkoutEndedWithoutTrial', () => {
  it('is true for a card step that failed, expired or was cancelled', () => {
    expect(checkoutEndedWithoutTrial('failed')).toBe(true);
    expect(checkoutEndedWithoutTrial('canceled')).toBe(true);
    expect(checkoutEndedWithoutTrial('expired')).toBe(true);
  });

  it('is false while it is open, paid or unknown', () => {
    expect(checkoutEndedWithoutTrial('pending')).toBe(false);
    expect(checkoutEndedWithoutTrial('paid')).toBe(false);
    expect(checkoutEndedWithoutTrial('unknown')).toBe(false);
    expect(checkoutEndedWithoutTrial(undefined)).toBe(false);
  });
});

describe('resolveTrialGateView', () => {
  const base = { canManageBilling: true, trialReturn: null, checkoutStatus: undefined, waitedTooLong: false } as const;

  it('shows no gate unless a trial is available', () => {
    expect(resolveTrialGateView({ ...base, subscription: undefined })).toBe('none');
    expect(resolveTrialGateView({ ...base, subscription: {} })).toBe('none');
    expect(resolveTrialGateView({ ...base, subscription: { trialAvailable: false } })).toBe('none');
  });

  it('lets an owner or admin choose a plan', () => {
    expect(resolveTrialGateView({ ...base, subscription: { trialAvailable: true } })).toBe('choose');
  });

  it('asks everyone else to ask an owner or admin', () => {
    expect(resolveTrialGateView({ ...base, canManageBilling: false, subscription: { trialAvailable: true } })).toBe('ask-owner');
  });

  it('waits for the webhook after Mollie returns, paid or not yet known', () => {
    const input = { ...base, subscription: { trialAvailable: true }, trialReturn: { checkoutId: 'bpy_1' } };
    expect(resolveTrialGateView(input)).toBe('starting');
    expect(resolveTrialGateView({ ...input, checkoutStatus: 'paid' })).toBe('starting');
    expect(resolveTrialGateView({ ...input, checkoutStatus: 'pending' })).toBe('starting');
  });

  it('offers a manual check once the wait ran out', () => {
    const input = { ...base, subscription: { trialAvailable: true }, trialReturn: { checkoutId: 'bpy_1' }, checkoutStatus: 'paid' as const };
    expect(resolveTrialGateView({ ...input, waitedTooLong: true })).toBe('slow');
  });

  it('shows a retry when the card step failed or was cancelled', () => {
    const input = { ...base, subscription: { trialAvailable: true }, trialReturn: { checkoutId: 'bpy_1' } };
    expect(resolveTrialGateView({ ...input, checkoutStatus: 'failed' })).toBe('failed');
    expect(resolveTrialGateView({ ...input, checkoutStatus: 'canceled', waitedTooLong: true })).toBe('failed');
  });

  it('renders the app as soon as the trial has started, whatever the return says', () => {
    const input = { ...base, trialReturn: { checkoutId: 'bpy_1' }, checkoutStatus: 'paid' as const };
    expect(resolveTrialGateView({ ...input, subscription: { trialAvailable: false } })).toBe('none');
  });
});

describe('a flat price', () => {
  const family = plan({ slug: 'family', monthlyPrice: 2400, yearlyPrice: 24000, flatPrice: true, maxMembers: 6 });

  it('charges the same for one person and for six', () => {
    expect(trialFirstCharge(family, 1, 'monthly')).toBe(2400);
    expect(trialFirstCharge(family, 6, 'monthly')).toBe(2400);
    expect(trialFirstCharge(family, 6, 'yearly')).toBe(24000);
  });
});

describe('lockoutPlan', () => {
  const personal = plan({ slug: 'personal', maxMembers: 1, displayOrder: 5 });
  const family = plan({ slug: 'family', maxMembers: 6, displayOrder: 6 });

  it('is Business where it is offered', () => {
    expect(lockoutPlan([starter, business], starter.id, 3)?.slug).toBe('business');
  });

  it('is the plan the workspace was on where Business is not offered', () => {
    expect(lockoutPlan([personal, family], family.id, 1)?.slug).toBe('family');
  });

  it('is else the first plan with room for the members', () => {
    expect(lockoutPlan([personal, family], null, 4)?.slug).toBe('family');
    expect(lockoutPlan([personal, family], null, 1)?.slug).toBe('personal');
    expect(lockoutPlan([], null, 1)).toBeNull();
    expect(lockoutPlan(undefined, null, 1)).toBeNull();
  });
});
