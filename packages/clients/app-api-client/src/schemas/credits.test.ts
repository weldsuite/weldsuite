import { describe, expect, it } from 'vitest';
import {
  TOP_UP_MAX_CREDITS,
  TOP_UP_MIN_CREDITS,
  TOP_UP_PRESETS,
  creditTopupCheckoutSchema,
  isTopUpAmount,
  topUpPriceCents,
} from './credits';

describe('credit top-up checkout', () => {
  it('buys a whole number of credits from 1,000 to 1,000,000', () => {
    for (const amount of [TOP_UP_MIN_CREDITS, 12_345, TOP_UP_MAX_CREDITS]) {
      expect(creditTopupCheckoutSchema.safeParse({ amount }).success, `${amount}`).toBe(true);
      expect(isTopUpAmount(amount)).toBe(true);
    }
    for (const amount of [0, 999, 1_000_001, 1000.5, Number.NaN]) {
      expect(creditTopupCheckoutSchema.safeParse({ amount }).success, `${amount}`).toBe(false);
      expect(isTopUpAmount(amount)).toBe(false);
    }
    expect(isTopUpAmount(undefined)).toBe(false);
    // The dialog before amounts sent a package: no longer a top-up.
    expect(creditTopupCheckoutSchema.safeParse({ packageId: 'pkg_small' }).success).toBe(false);
  });

  it('prices a credit at a cent, and offers presets it can buy', () => {
    expect(topUpPriceCents(TOP_UP_MIN_CREDITS)).toBe(1_000);
    expect(topUpPriceCents(5_000)).toBe(5_000);
    for (const preset of TOP_UP_PRESETS) expect(isTopUpAmount(preset)).toBe(true);
  });

  it('keeps the return addresses on platform origins', () => {
    const body = {
      amount: 5_000,
      successUrl: 'https://app.weldsuite.eu/w/acme/settings/billing?credits=success',
      cancelUrl: 'https://evil.example/settings/billing',
    };
    const parsed = creditTopupCheckoutSchema.safeParse(body);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['cancelUrl']);
  });
});
