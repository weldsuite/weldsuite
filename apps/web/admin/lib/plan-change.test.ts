import { describe, expect, it } from 'vitest';
import type { MollieBillingAccount, PlanOption, WorkspaceBilling } from './billing-types';
import {
  compActive,
  compFormProblem,
  compPlanOptions,
  paidFormState,
  paidPlanOptions,
  parseSeats,
  parseUntil,
  planChangeOffer,
} from './plan-change';

const now = new Date('2026-12-21T12:00:00Z');

const plan = (id: string, slug: string, priceMonthly: string, extra: Partial<PlanOption> = {}): PlanOption => ({
  id,
  name: slug,
  slug,
  priceMonthly,
  priceYearly: '0',
  currency: 'EUR',
  maxUsers: null,
  isActive: true,
  ...extra,
});

const plans: PlanOption[] = [
  plan('pln_free', 'free', '0'),
  plan('pln_starter', 'starter', '12.00'),
  plan('pln_business', 'business', '25.00', { maxUsers: 50 }),
  plan('pln_enterprise', 'enterprise', '0'),
  plan('pln_old', 'legacy', '9.00', { isActive: false }),
  plan('pln_usd', 'dollar', '10.00', { currency: 'USD' }),
];

const billing: WorkspaceBilling = {
  workspaceId: 'ws_1',
  planId: 'pln_starter',
  planName: 'starter',
  purchasedSeats: 3,
  subscriptionStatus: 'active',
  subscriptionCycle: 'monthly',
  currentPeriodEnd: '2027-01-01T00:00:00.000Z',
  cancelAtPeriodEnd: false,
  paidPlanRequired: false,
  trialExpiredAt: null,
  paywallDeletionAt: null,
  comp: null,
};

const account: MollieBillingAccount = {
  customerId: 'cst_1',
  mandateId: 'mdt_1',
  mandateMethod: 'creditcard',
  mandateLabel: 'Visa •••• 4242',
  unitAmount: 1200,
  currency: 'EUR',
  anchorDay: 1,
  nextChargeAt: '2027-01-01T00:00:00.000Z',
  scheduled: null,
  pastDue: null,
};

describe('planChangeOffer', () => {
  it('offers a paid change to a running subscription on Mollie', () => {
    expect(planChangeOffer(billing, account, now)).toEqual({
      paidBlock: null,
      payingThroughMollie: true,
      dropsRenewal: false,
      comped: false,
    });
  });

  it('takes a renewal without a payment method for not paying through Mollie, and drops it on a comp', () => {
    // A workspace that moved from Global, past its renewal with no card added.
    const moved = { ...account, customerId: null, mandateId: null, mandateMethod: null, mandateLabel: null };
    const ended = { ...billing, subscriptionStatus: 'past_due', currentPeriodEnd: '2026-12-01T00:00:00.000Z' };
    expect(planChangeOffer(ended, moved, now)).toEqual({
      paidBlock: 'not_paying',
      payingThroughMollie: false,
      dropsRenewal: true,
      comped: false,
    });
    // A Mollie customer without a mandate can't be charged either.
    expect(planChangeOffer(billing, { ...account, mandateId: null }, now)).toMatchObject({
      payingThroughMollie: false,
      dropsRenewal: true,
    });
    // Nothing renews: nothing to drop.
    expect(planChangeOffer(billing, { ...moved, nextChargeAt: null }, now).dropsRenewal).toBe(false);
    expect(planChangeOffer(billing, null, now).dropsRenewal).toBe(false);
  });

  it('offers only a comp without a running subscription on Mollie', () => {
    expect(planChangeOffer(billing, null, now)).toMatchObject({ paidBlock: 'not_paying', payingThroughMollie: false });
    expect(planChangeOffer(billing, { ...account, nextChargeAt: null }, now).paidBlock).toBe('not_paying');
    expect(planChangeOffer({ ...billing, subscriptionStatus: 'canceled' }, account, now).paidBlock).toBe('not_paying');
    expect(planChangeOffer({ ...billing, currentPeriodEnd: '2026-12-01T00:00:00.000Z' }, account, now).paidBlock).toBe(
      'not_paying',
    );
  });

  it('wants an open charge paid and a comp ended first', () => {
    const pastDue = { ...account, pastDue: { since: '2026-12-02T00:00:00.000Z', remindedAt: null, charge: null } };
    expect(planChangeOffer({ ...billing, subscriptionStatus: 'past_due' }, pastDue, now).paidBlock).toBe('past_due');
    const comp = { grantedAt: '2026-12-01T00:00:00.000Z', endsAt: null, grantedBy: 'ops@weldsuite.eu', reason: 'demo' };
    expect(planChangeOffer({ ...billing, comp }, account, now)).toMatchObject({ paidBlock: 'comped', comped: true });
  });
});

describe('compActive', () => {
  const comp = { grantedAt: '2026-12-01T00:00:00.000Z', endsAt: null, grantedBy: null, reason: null };
  it('is on until its end', () => {
    expect(compActive({ comp: null }, now)).toBe(false);
    expect(compActive({ comp }, now)).toBe(true);
    expect(compActive({ comp: { ...comp, endsAt: '2027-01-01T00:00:00.000Z' } }, now)).toBe(true);
    expect(compActive({ comp: { ...comp, endsAt: '2026-12-20T00:00:00.000Z' } }, now)).toBe(false);
  });
});

describe('plan options', () => {
  it('sells every paid EUR plan, an unpriced one included, and keeps a retired current plan', () => {
    expect(paidPlanOptions(plans, 'pln_starter').map((p) => p.id)).toEqual([
      'pln_starter',
      'pln_business',
      'pln_enterprise',
    ]);
    expect(paidPlanOptions(plans, 'pln_old').map((p) => p.id)).toContain('pln_old');
  });

  it('comps any active plan but Free', () => {
    expect(compPlanOptions(plans, null).map((p) => p.id)).toEqual([
      'pln_starter',
      'pln_business',
      'pln_enterprise',
      'pln_usd',
    ]);
  });
});

describe('parseSeats', () => {
  it('reads a whole number above zero', () => {
    expect(parseSeats('5')).toBe(5);
    expect(parseSeats(' 12 ')).toBe(12);
    expect(parseSeats('0')).toBeNull();
    expect(parseSeats('2.5')).toBeNull();
    expect(parseSeats('-1')).toBeNull();
    expect(parseSeats('')).toBeNull();
  });
});

describe('paidFormState', () => {
  const context = { plans: paidPlanOptions(plans, billing.planId), billing, account };
  const state = (planId: string, seats: string, price: string, inUse = 2) =>
    paidFormState({ planId, seats, price, inUse }, context);

  it('totals a flat price once, whatever the number of people', () => {
    const family = plan('pln_family', 'family', '24.00', { maxUsers: 6, flatPrice: true, priceIncludesVat: true });
    const state = paidFormState(
      { planId: 'pln_family', seats: '6', price: '24', inUse: 4 },
      { plans: [...plans, family], billing, account },
    );
    expect(state).toMatchObject({ problem: null, seats: 6, cents: 2400, total: 2400, maxSeats: 6 });
  });

  it('reads a new plan, seats and price with the total and list price', () => {
    expect(state('pln_business', '5', '19.50')).toMatchObject({
      problem: null,
      seats: 5,
      cents: 1950,
      listPrice: 2500,
      total: 9750,
      maxSeats: 50,
      minSeats: 2,
    });
  });

  it('allows free seats and an unpriced plan', () => {
    expect(state('pln_business', '5', '0').problem).toBeNull();
    expect(state('pln_enterprise', '5', '30')).toMatchObject({ problem: null, listPrice: null });
  });

  it('names the first problem', () => {
    expect(state('pln_nope', '5', '20').problem).toBe('plan');
    expect(state('pln_business', 'five', '20').problem).toBe('seats');
    expect(state('pln_business', '1', '20').problem).toBe('too_few_seats');
    expect(state('pln_business', '51', '20').problem).toBe('too_many_seats');
    expect(state('pln_business', '5', '20,555').problem).toBe('price');
    expect(state('pln_business', '5', '10000.01').problem).toBe('price_too_high');
    expect(state('pln_starter', '3', '12').problem).toBe('unchanged');
  });

  it('needs at least one seat when nobody is in the workspace', () => {
    expect(state('pln_business', '0', '20', 0).problem).toBe('seats');
    expect(state('pln_business', '1', '20', 0).problem).toBeNull();
  });
});

describe('parseUntil', () => {
  it('takes a real date after today', () => {
    expect(parseUntil('2027-06-30', now)).toBe('2027-06-30');
    expect(parseUntil('2026-12-21', now)).toBe('2026-12-21');
    expect(parseUntil('2026-12-20', now)).toBeNull();
    expect(parseUntil('2027-02-30', now)).toBeNull();
    expect(parseUntil('30-06-2027', now)).toBeNull();
  });
});

describe('compFormProblem', () => {
  const input = { planId: 'pln_business', seats: '5', until: '', inUse: 2, withPlan: true };
  const options = compPlanOptions(plans, null);

  it('takes a plan, seats and an optional end', () => {
    expect(compFormProblem(input, options, now)).toBeNull();
    expect(compFormProblem({ ...input, until: '2027-06-30' }, options, now)).toBeNull();
  });

  it('names the first problem', () => {
    expect(compFormProblem({ ...input, planId: 'pln_free' }, options, now)).toBe('plan');
    expect(compFormProblem({ ...input, seats: 'x' }, options, now)).toBe('seats');
    expect(compFormProblem({ ...input, seats: '1' }, options, now)).toBe('too_few_seats');
    expect(compFormProblem({ ...input, seats: '60' }, options, now)).toBe('too_many_seats');
    expect(compFormProblem({ ...input, until: '2026-01-01' }, options, now)).toBe('until');
  });

  it('asks a workspace paying through Mollie for the end only', () => {
    expect(compFormProblem({ ...input, planId: '', seats: '', withPlan: false }, options, now)).toBeNull();
  });
});
