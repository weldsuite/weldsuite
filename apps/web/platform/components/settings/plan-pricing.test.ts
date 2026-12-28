import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import {
  billedSeats,
  countryName,
  formatPlanPrice,
  hasRunningPlan,
  markInclVat,
  netOfCents,
  planCharge,
  planPeopleText,
  priceFractionDigits,
  plansVatNote,
  vatOfCents,
  vatRateText,
  type PlanOfSubscription,
} from './plan-pricing';

const starter = (overrides: PlanOfSubscription): PlanOfSubscription => ({
  planId: 'plan_starter',
  planSlug: 'starter',
  status: 'active',
  ...overrides,
});

describe('hasRunningPlan', () => {
  it('reads Mollie’s price per cycle', () => {
    expect(hasRunningPlan(starter({ provider: 'mollie', pricePerCycle: 1200 }))).toBe(true);
  });

  it('is true on Mollie when staff made the seats free', () => {
    expect(hasRunningPlan(starter({ provider: 'mollie', pricePerCycle: 0 }))).toBe(true);
  });

  it('is false on Mollie without a price: a comp, a trial, a plan in its grace period', () => {
    expect(hasRunningPlan(starter({ provider: 'mollie' }))).toBe(false);
    expect(hasRunningPlan(starter({ provider: 'mollie', status: 'canceled' }))).toBe(false);
  });

  it('is true on Mollie during the free trial of a plan, which sends no price yet', () => {
    expect(hasRunningPlan(starter({ provider: 'mollie', status: 'trialing' }))).toBe(true);
    expect(hasRunningPlan(starter({ provider: 'mollie', status: 'trialing', planId: null }))).toBe(false);
  });

  it('falls back to an active or past-due plan on Global', () => {
    expect(hasRunningPlan(starter({}))).toBe(true);
    expect(hasRunningPlan(starter({ status: 'past_due' }))).toBe(true);
    expect(hasRunningPlan(starter({ status: 'trialing' }))).toBe(false);
    expect(hasRunningPlan(starter({ status: 'canceled' }))).toBe(false);
    expect(hasRunningPlan(starter({ planSlug: 'free' }))).toBe(false);
    expect(hasRunningPlan(starter({ planId: null }))).toBe(false);
  });

  it('is false without a subscription', () => {
    expect(hasRunningPlan(null)).toBe(false);
    expect(hasRunningPlan(undefined)).toBe(false);
  });
});

describe('formatPlanPrice', () => {
  it('drops the decimals of a whole amount and keeps two otherwise', () => {
    expect(formatPlanPrice(1200, 'EUR')).toBe('€12');
    expect(formatPlanPrice(1452, 'EUR')).toBe('€14.52');
    expect(formatPlanPrice(4900)).toBe('$49');
  });
});

describe('vatOfCents', () => {
  it('rounds half up, as the server totals a line', () => {
    expect(vatOfCents(1200, 2100)).toBe(252);
    expect(vatOfCents(3333, 2100)).toBe(700); // 699.93
    expect(vatOfCents(50, 2100)).toBe(11); // 10.5
    expect(vatOfCents(1000, 2550)).toBe(255);
  });

  it('is zero for reverse charge, outside the EU and nothing to charge', () => {
    expect(vatOfCents(1200, 0)).toBe(0);
    expect(vatOfCents(0, 2100)).toBe(0);
  });
});

describe('vatRateText', () => {
  it('drops a whole rate’s decimals and keeps a fraction', () => {
    expect(vatRateText(2100, 'en')).toBe('21');
    expect(vatRateText(2550, 'en')).toBe('25.5');
    expect(vatRateText(2550, 'nl')).toBe('25,5');
  });
});

describe('countryName', () => {
  it('names the country in the UI language', () => {
    expect(countryName('NL', 'en')).toBe('Netherlands');
    expect(countryName('BE', 'nl')).toBe('België');
  });

  it('keeps the code when it cannot be named', () => {
    expect(countryName('not a code', 'en')).toBe('not a code');
  });
});

describe('netOfCents', () => {
  it('takes the VAT out as the server does', () => {
    // €24.00 at 21% is €19.83 and €4.17, where 21% of €19.83 is €4.16.
    expect(netOfCents(2400, 2100)).toBe(1983);
    expect(netOfCents(2400, 1900)).toBe(2017);
    expect(netOfCents(2400, 0)).toBe(2400);
    expect(netOfCents(0, 2100)).toBe(0);
  });
});

describe('planCharge', () => {
  it('adds the VAT to a price before VAT', () => {
    expect(planCharge({}, 5800, 2100)).toEqual({ tax: 1218, total: 7018 });
    expect(planCharge({ priceIncludesVat: false }, 5800, null)).toEqual({ tax: null, total: 5800 });
  });

  it('keeps the total of a price including VAT, whatever the rate', () => {
    const plan = { priceIncludesVat: true };
    expect(planCharge(plan, 2400, 2100)).toEqual({ tax: 417, total: 2400 });
    expect(planCharge(plan, 2400, 0)).toEqual({ tax: 0, total: 2400 });
    expect(planCharge(plan, 2400, undefined)).toEqual({ tax: null, total: 2400 });
  });
});

describe('flat prices', () => {
  const copy = en.settings.billing;

  it('bills one seat on a flat price and every seat otherwise', () => {
    expect(billedSeats({ flatPrice: true }, 6)).toBe(1);
    expect(billedSeats({}, 6)).toBe(6);
  });

  it('says how many people the price is for', () => {
    expect(planPeopleText({ maxMembers: 1 }, copy.planPrice)).toBe('For 1 person');
    expect(planPeopleText({ maxMembers: 6 }, copy.planPrice)).toBe('Up to 6 people for one price');
    expect(planPeopleText({}, copy.planPrice)).toBe('One price for everyone');
  });

  it('marks only a price that includes VAT', () => {
    expect(markInclVat({ priceIncludesVat: true }, 'Per month', copy.planPrice)).toBe('Per month incl. VAT');
    expect(markInclVat({}, 'Per month', copy.planPrice)).toBe('Per month');
  });

  it('says of a list of plans whether VAT is in the prices', () => {
    expect(plansVatNote([{}, {}], copy)).toBe(copy.mollie.excludingVat);
    expect(plansVatNote([{ priceIncludesVat: true }], copy)).toBe(copy.planPrice.includingVat);
    expect(plansVatNote([{ priceIncludesVat: true }, {}], copy)).toBe(copy.planPrice.excludingVatUnlessMarked);
  });
});

describe('priceFractionDigits', () => {
  it('shows no decimals on a whole amount and always two on another', () => {
    const show = (cents: number) => (cents / 100).toLocaleString('en-US', priceFractionDigits(cents));
    expect(show(4900)).toBe('49');
    expect(show(3190)).toBe('31.90');
    expect(show(3195)).toBe('31.95');
  });
});
