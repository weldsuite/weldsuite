import { describe, it, expect } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import {
  annualSavingPercent,
  annualSavingSummary,
  fillTemplate,
  formatPlanFeatures,
  formatStorageGb,
  offeredPlans,
  planCardFeatures,
  planGridLineLeft,
  planIncludesApp,
  planNameFromSlug,
  planSeatCell,
  planStorefrontFeeLine,
  planSeatLimit,
  planSeatLine,
  resolvePlanKey,
} from './plan-features';

describe('formatPlanFeatures', () => {
  it('keys the feature list by slug', () => {
    expect(formatPlanFeatures({ slug: 'business', name: 'Business Plan' })).toEqual(en.settings.planFeatures.business);
    expect(formatPlanFeatures({ slug: 'scale', name: 'Scale (Annual)' })).toEqual(en.settings.planFeatures.scale);
  });

  it('falls back to the lowercased name when the slug is unknown', () => {
    expect(formatPlanFeatures({ slug: 'legacy-scale', name: 'Scale' })).toEqual(en.settings.planFeatures.scale);
  });

  it('returns an empty list for an unknown plan', () => {
    expect(formatPlanFeatures({ slug: 'mystery', name: 'Mystery' })).toEqual([]);
  });
});

describe('planIncludesApp', () => {
  it('gives a plan without a list every app', () => {
    expect(planIncludesApp({}, 'weldcrm')).toBe(true);
    expect(planIncludesApp({ apps: null }, 'weldcrm')).toBe(true);
  });

  it('reads the list whatever name the app goes by', () => {
    const starter = { apps: ['weldmail', 'weldsocial'] };
    expect(planIncludesApp(starter, 'weldmail')).toBe(true);
    expect(planIncludesApp(starter, 'social')).toBe(true);
    expect(planIncludesApp(starter, 'weldcrm')).toBe(false);
  });
});

describe('SSO on the plan cards', () => {
  it('is listed on Business+, not on Business', () => {
    expect(formatPlanFeatures({ slug: 'business', name: 'Business' })).not.toContain('SSO / SAML');
    expect(formatPlanFeatures({ slug: 'business-plus', name: 'Business+' })).toContain('SSO / SAML');
    expect(formatPlanFeatures({ slug: 'starter', name: 'Starter' }).length).toBeGreaterThan(0);
  });
});

describe('offeredPlans', () => {
  const plans = [
    { id: 'plan_free', slug: 'free' },
    { id: 'plan_starter', slug: 'starter' },
    { id: 'plan_business', slug: 'business' },
  ];

  it('leaves Free out for a workspace that is not on it', () => {
    expect(offeredPlans(plans, 'plan_business').map((p) => p.slug)).toEqual(['starter', 'business']);
    expect(offeredPlans(plans, null).map((p) => p.slug)).toEqual(['starter', 'business']);
    expect(offeredPlans(plans, undefined).map((p) => p.slug)).toEqual(['starter', 'business']);
  });

  it('keeps Free for a workspace still on it', () => {
    expect(offeredPlans(plans, 'plan_free').map((p) => p.slug)).toEqual(['free', 'starter', 'business']);
  });
});

describe('planGridLineLeft', () => {
  it('centres each line in the gap between the cards', () => {
    expect([1, 2, 3].map((index) => planGridLineLeft(index, 4))).toEqual([
      'calc(25% - 4.5px)',
      'calc(50% - 0.5px)',
      'calc(75% + 3.5px)',
    ]);
    expect([1, 2].map((index) => planGridLineLeft(index, 3))).toEqual([
      'calc(33.3333% - 3.1667px)',
      'calc(66.6667% + 2.1667px)',
    ]);
  });
});

describe('resolvePlanKey', () => {
  it('prefers the slug when the table has a column for it', () => {
    const row = { free: true, business: false };
    expect(resolvePlanKey({ slug: 'business', name: 'Business Plan' }, row)).toBe('business');
    expect(resolvePlanKey({ slug: 'other', name: 'Free' }, row)).toBe('free');
  });
});

const copy = {
  seatsOne: '1 user',
  seatsUpTo: 'Up to {count} users',
  seatsUnlimited: 'Unlimited users',
  seatsCustom: 'Custom seat limit',
  allAppsIncluded: 'All apps included (calls billed separately)',
  storagePerSeat: '{size} storage per user',
  storefrontFee: '{percent}% transaction fee on online store sales',
  storefrontFeeNone: 'No transaction fee on online store sales',
};

describe('planSeatLimit / planSeatLine', () => {
  it('follows the enforced member cap (plans.max_users)', () => {
    expect(planSeatLimit({ slug: 'free', maxMembers: 1 })).toEqual({ kind: 'exact', count: 1 });
    expect(planSeatLimit({ slug: 'business', maxMembers: 10 })).toEqual({ kind: 'upTo', count: 10 });
    expect(planSeatLimit({ slug: 'scale', maxMembers: undefined })).toEqual({ kind: 'unlimited' });
    expect(planSeatLimit({ slug: 'enterprise', maxMembers: undefined })).toEqual({ kind: 'custom' });
  });

  it('words the seat line from the cap, not from copy written by hand', () => {
    expect(planSeatLine({ slug: 'free', maxMembers: 1 }, copy)).toBe('1 user');
    expect(planSeatLine({ slug: 'business', maxMembers: 10 }, copy)).toBe('Up to 10 users');
    expect(planSeatLine({ slug: 'business', maxMembers: 25 }, copy)).toBe('Up to 25 users');
    expect(planSeatLine({ slug: 'scale', maxMembers: undefined }, copy)).toBe('Unlimited users');
  });

  it('fills the comparison table cell', () => {
    const cell = { seatsOne: '1', seatsUpTo: 'Up to {count}', unlimited: 'Unlimited', custom: 'Custom' };
    expect(planSeatCell({ slug: 'free', maxMembers: 1 }, cell)).toBe('1');
    expect(planSeatCell({ slug: 'business', maxMembers: 10 }, cell)).toBe('Up to 10');
    expect(planSeatCell({ slug: 'enterprise', maxMembers: undefined }, cell)).toBe('Custom');
  });
});

describe('planCardFeatures', () => {
  it('leads with the seat line and only Free claims all apps', () => {
    const free = planCardFeatures({ slug: 'free', name: 'Free', maxMembers: 1 }, copy);
    expect(free.slice(0, 2)).toEqual(['1 user', copy.allAppsIncluded]);
    expect(free).not.toContain('Two-factor authentication');
    const business = planCardFeatures({ slug: 'business', name: 'Business', maxMembers: 10 }, copy);
    expect(business[0]).toBe('Up to 10 users');
    expect(business).not.toContain(copy.allAppsIncluded);
  });

  it('says the storage the plan row states', () => {
    const lines = planCardFeatures({ slug: 'business', name: 'Business', maxMembers: 10, fileStorageGbPerSeat: 250 }, copy);
    expect(lines[1]).toBe('250 GB storage per user');
    expect(planCardFeatures({ slug: 'business', name: 'Business', maxMembers: 10 }, copy).join()).not.toContain('storage');
    expect(formatStorageGb(1000)).toBe('1 TB');
    expect(formatStorageGb(1000, 'fr-FR')).toMatch(/^1\s?To$/);
  });

  it('adds the storefront fee once the plans page sends one', () => {
    const shadow = planCardFeatures({ slug: 'business', name: 'Business', maxMembers: 10, storefrontFeeBasisPoints: null }, copy);
    expect(shadow.some((line) => line.includes('transaction fee'))).toBe(false);
    const live = planCardFeatures({ slug: 'business', name: 'Business', maxMembers: 10, storefrontFeeBasisPoints: 150 }, copy);
    expect(live[1]).toBe('1.5% transaction fee on online store sales');
  });
});

describe('planStorefrontFeeLine', () => {
  it('formats the rate for the locale and says when there is none', () => {
    expect(planStorefrontFeeLine({ storefrontFeeBasisPoints: 150 }, copy, 'nl-NL')).toBe('1,5% transaction fee on online store sales');
    expect(planStorefrontFeeLine({ storefrontFeeBasisPoints: 200 }, copy)).toBe('2% transaction fee on online store sales');
    expect(planStorefrontFeeLine({ storefrontFeeBasisPoints: 0 }, copy)).toBe(copy.storefrontFeeNone);
    expect(planStorefrontFeeLine({}, copy)).toBeNull();
  });
});

describe('annual saving', () => {
  const business = { monthlyPrice: 4000, yearlyPrice: 42000 };
  const scale = { monthlyPrice: 7000, yearlyPrice: 72000 };

  it('is computed from the real monthly and annual prices', () => {
    expect(annualSavingPercent(business)).toBe(13); // $40 -> $35 per month, 12.5%
    expect(annualSavingPercent(scale)).toBe(14); // $70 -> $60 per month, 14.3%
  });

  it('is zero for free, on-request and unpriced-annual plans', () => {
    expect(annualSavingPercent({ monthlyPrice: 0, yearlyPrice: 0 })).toBe(0);
    expect(annualSavingPercent({ monthlyPrice: 4000, yearlyPrice: 0 })).toBe(0);
    expect(annualSavingPercent({ monthlyPrice: 0, yearlyPrice: 0, priceOnRequest: true })).toBe(0);
  });

  it('advertises "up to" the largest saving when the plans differ', () => {
    expect(annualSavingSummary([{ monthlyPrice: 0, yearlyPrice: 0 }, business, scale])).toEqual({ percent: 14, isRange: true });
    expect(annualSavingSummary([scale, scale])).toEqual({ percent: 14, isRange: false });
    expect(annualSavingSummary([{ monthlyPrice: 0, yearlyPrice: 0 }])).toEqual({ percent: 0, isRange: false });
  });
});

describe('fillTemplate', () => {
  it('replaces known placeholders and leaves unknown ones', () => {
    expect(fillTemplate('Up to {count} users', { count: 10 })).toBe('Up to 10 users');
    expect(fillTemplate('{a} {b}', { a: 1 })).toBe('1 {b}');
  });
});

describe('planNameFromSlug', () => {
  it('writes the slug as a name', () => {
    expect(planNameFromSlug('free')).toBe('Free');
    expect(planNameFromSlug('business-plus')).toBe('Business Plus');
  });
});
