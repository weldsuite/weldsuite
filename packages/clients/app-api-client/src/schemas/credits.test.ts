import { describe, expect, it } from 'vitest';
import {
  AUTO_TOP_UP_THRESHOLD_MAX,
  AUTO_TOP_UP_THRESHOLD_MIN,
  TOP_UP_MAX_CREDITS,
  TOP_UP_MIN_CREDITS,
  TOP_UP_PRESETS,
  autoTopUpSettingsSchema,
  autoTopUpUpdateSchema,
  creditTopupCheckoutSchema,
  isAutoTopUpThreshold,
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

describe('auto top-up', () => {
  it('starts below a whole number of credits and buys what a top-up can', () => {
    const body = { enabled: true, threshold: 1_000, amount: 5_000 };
    expect(autoTopUpUpdateSchema.safeParse(body).success).toBe(true);
    for (const threshold of [AUTO_TOP_UP_THRESHOLD_MIN, AUTO_TOP_UP_THRESHOLD_MAX]) {
      expect(autoTopUpUpdateSchema.safeParse({ ...body, threshold }).success, `${threshold}`).toBe(true);
      expect(isAutoTopUpThreshold(threshold)).toBe(true);
    }
    for (const threshold of [0, 1_000_001, 10.5]) {
      expect(autoTopUpUpdateSchema.safeParse({ ...body, threshold }).success, `${threshold}`).toBe(false);
      expect(isAutoTopUpThreshold(threshold)).toBe(false);
    }
    expect(isAutoTopUpThreshold(undefined)).toBe(false);
    for (const amount of [999, 1_000_001, 1_500.5]) {
      expect(autoTopUpUpdateSchema.safeParse({ ...body, amount }).success, `${amount}`).toBe(false);
    }
    // The settings it answers are not part of the body.
    expect(autoTopUpUpdateSchema.safeParse({ ...body, paymentMethod: true }).success).toBe(false);
  });

  it('reads the settings the server answers', () => {
    const settings = {
      available: true,
      paymentMethod: true,
      enabled: false,
      threshold: 1_000,
      amount: 5_000,
      lastTopUpAt: null,
      failedAt: '2026-12-05T10:00:00.000Z',
    };
    expect(autoTopUpSettingsSchema.parse(settings)).toEqual(settings);
    expect(autoTopUpSettingsSchema.safeParse({ ...settings, failedAt: undefined }).success).toBe(false);
  });
});
