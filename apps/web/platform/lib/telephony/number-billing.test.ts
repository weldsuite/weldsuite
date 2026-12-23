import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import type { AutoTopUpSettings } from '@weldsuite/app-api-client/schemas/credits';
import type { NumberBilling } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));

import {
  CREDITS_PAY,
  billingProblem,
  canOfferAutoTopUp,
  creditsText,
  parseBillingProblem,
  priceText,
} from './number-billing';

const t = en.settings.phoneNumbers.newNumber;

const PLAN: NumberBilling = {
  payer: 'plan',
  hasPaymentMethod: true,
  pastDue: false,
  renewsAt: '2027-01-14T10:00:00.000Z',
};

const TOP_UP: AutoTopUpSettings = {
  available: true,
  paymentMethod: true,
  enabled: false,
  threshold: 200,
  amount: 1000,
  lastTopUpAt: null,
  failedAt: null,
};

describe('prices', () => {
  it('writes credits with the unit in the right number, grouped, and what they are worth', () => {
    expect(creditsText(1, t)).toBe('1 credit (€0.01)');
    expect(creditsText(250, t)).toBe('250 credits (€2.50)');
    expect(creditsText(1250, t)).toBe('1,250 credits (€12.50)');
  });

  it('writes a price in credits only where credits pay it', () => {
    expect(priceText(250, CREDITS_PAY, t)).toBe('250 credits (€2.50)');
    expect(priceText(250, PLAN, t)).toBe('€2.50');
    expect(priceText(250, { ...PLAN, payer: 'plan_required' }, t)).toBe('€2.50');
  });
});

describe('billingProblem', () => {
  it('finds nothing in the way of a plan that can be charged, or of credits', () => {
    expect(billingProblem(PLAN)).toBeNull();
    expect(billingProblem(CREDITS_PAY)).toBeNull();
  });

  it('names what is in the way otherwise', () => {
    expect(billingProblem({ ...PLAN, payer: 'plan_required', hasPaymentMethod: false })).toBe('planRequired');
    expect(billingProblem({ ...PLAN, pastDue: true })).toBe('paymentOutstanding');
    expect(billingProblem({ ...PLAN, hasPaymentMethod: false })).toBe('paymentMethodRequired');
  });
});

describe('parseBillingProblem', () => {
  it.each([
    ['PAID_PLAN_REQUIRED', 'planRequired'],
    ['PAYMENT_OUTSTANDING', 'paymentOutstanding'],
    ['PAYMENT_METHOD_REQUIRED', 'paymentMethodRequired'],
    ['PAYMENT_FAILED', 'paymentFailed'],
  ])('reads %s', (code, problem) => {
    expect(parseBillingProblem(new ApiError('failed', 402, { error: { code } }))).toBe(problem);
  });

  it('leaves every other error alone', () => {
    expect(parseBillingProblem(new ApiError('failed', 402, { error: { code: 'INSUFFICIENT_CREDITS' } }))).toBeNull();
    expect(parseBillingProblem(new Error('boom'))).toBeNull();
  });
});

describe('canOfferAutoTopUp', () => {
  it('offers it only where it runs, is off, and has a payment method', () => {
    expect(canOfferAutoTopUp(TOP_UP)).toBe(true);
    expect(canOfferAutoTopUp({ ...TOP_UP, enabled: true })).toBe(false);
    expect(canOfferAutoTopUp({ ...TOP_UP, available: false })).toBe(false);
    expect(canOfferAutoTopUp({ ...TOP_UP, paymentMethod: false })).toBe(false);
    expect(canOfferAutoTopUp(undefined)).toBe(false);
  });
});
