import { en } from '@weldsuite/i18n/locales/en';
import { normalizeAppCode } from '@weldsuite/permissions';
import { getTranslations } from '@/lib/i18n';
import type { Billing } from '@/lib/api/types/apps/billing.types';

// Curated feature lists per plan, keyed by plan slug, live in the locale files
// (`settings.planFeatures`). The seat limit and the apps line are not listed
// there: they are derived from the plan itself (see `planCardFeatures`) so they
// can never disagree with what is enforced.
const PLAN_FEATURE_SLUGS: Record<string, true> = {
  free: true,
  starter: true,
  business: true,
  'business-plus': true,
  scale: true,
  enterprise: true,
};

/** The free plans: for work, and for private people. */
const FREE_PLAN_SLUGS = new Set(['free', 'personal-free']);

/** A plan's slug as its name, where only the slug is known: `business-plus` → "Business Plus". */
export function planNameFromSlug(slug: string): string {
  return slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Whether the plan costs nothing and is never checked out. */
export function isFreeSlug(slug: string | null | undefined): boolean {
  return FREE_PLAN_SLUGS.has(slug ?? '');
}

/**
 * The plans to offer a workspace on `currentPlanId`. Free is no longer offered
 * (ADR BILL-020): it is listed only to a workspace still on it, as its current
 * plan. `GET /billing/plans-page` leaves it out for the others too.
 */
export function offeredPlans<P extends Pick<Billing.BillingPlan, 'id' | 'slug'>>(
  plans: readonly P[],
  currentPlanId: string | null | undefined,
): P[] {
  return plans.filter((plan) => !isFreeSlug(plan.slug) || plan.id === currentPlanId);
}

/**
 * `left` of the 1px line centred in the 16px gap (`gap-4`) after column
 * `index` of a grid of `columns` plan cards: `calc(25% - 4.5px)` after the
 * first of four.
 */
export function planGridLineLeft(index: number, columns: number): string {
  const percent = Number(((100 * index) / columns).toFixed(4));
  const offset = Number((16 * (index / columns - 0.5) - 0.5).toFixed(4));
  return `calc(${percent}% ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`;
}

// The slug is the stable key; the lowercased display name is only a fallback.
export function resolvePlanKey(plan: Pick<Billing.BillingPlan, 'slug' | 'name'>, known: Record<string, unknown>): string {
  if (plan.slug && plan.slug in known) return plan.slug;
  return plan.name.toLowerCase();
}

export function formatPlanFeatures(plan: Pick<Billing.BillingPlan, 'slug' | 'name'>): string[] {
  const lists: Record<string, readonly string[]> = getTranslations('settings')?.planFeatures ?? en.settings.planFeatures;
  return [...(lists[resolvePlanKey(plan, PLAN_FEATURE_SLUGS)] ?? [])];
}

/** Replaces `{name}` placeholders in a locale string. */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

/**
 * What the plan allows, from `plan.maxMembers` (the `plans.max_users` column
 * the invite path and Clerk's seat cap enforce). `null` is unlimited, except
 * on Enterprise, where it is agreed per contract.
 */
export type PlanSeatLimit =
  | { kind: 'exact'; count: 1 }
  | { kind: 'upTo'; count: number }
  | { kind: 'unlimited' }
  | { kind: 'custom' };

export function planSeatLimit(plan: Pick<Billing.BillingPlan, 'slug' | 'maxMembers'>): PlanSeatLimit {
  const max = plan.maxMembers;
  if (max == null || max <= 0) return plan.slug === 'enterprise' ? { kind: 'custom' } : { kind: 'unlimited' };
  if (max === 1) return { kind: 'exact', count: 1 };
  return { kind: 'upTo', count: max };
}

export interface PlanCardCopy extends StorefrontFeeCopy {
  seatsOne: string;
  seatsUpTo: string;
  seatsUnlimited: string;
  seatsCustom: string;
  allAppsIncluded: string;
  /** `{size} storage per user`. */
  storagePerSeat: string;
}

/** The storefront transaction fee line of a plan card (ADR COM-015). */
export interface StorefrontFeeCopy {
  /** `{percent}% transaction fee on online store sales`. */
  storefrontFee: string;
  storefrontFeeNone: string;
}

/** `150` basis points as `1.5` (`1,5` in Dutch): a percentage without the sign. */
export function basisPointsPercent(basisPoints: number, intlLocale = 'en'): string {
  return new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(basisPoints / 100);
}

/**
 * The plan's storefront transaction fee line, or `null` while the install
 * doesn't take the fee (the plans page then sends no rate).
 */
export function planStorefrontFeeLine(
  plan: Pick<Billing.BillingPlan, 'storefrontFeeBasisPoints'>,
  copy: StorefrontFeeCopy,
  intlLocale = 'en',
): string | null {
  const basisPoints = plan.storefrontFeeBasisPoints;
  if (basisPoints == null) return null;
  if (basisPoints <= 0) return copy.storefrontFeeNone;
  return fillTemplate(copy.storefrontFee, { percent: basisPointsPercent(basisPoints, intlLocale) });
}

/** `250` as "250 GB", `1000` as "1 TB", in the locale's own unit ("1 To" in French). */
export function formatStorageGb(gb: number, intlLocale = 'en'): string {
  const [value, unit] = gb >= 1000 ? [gb / 1000, 'terabyte'] : [gb, 'gigabyte'];
  return new Intl.NumberFormat(intlLocale, { style: 'unit', unit, maximumFractionDigits: 1 }).format(value);
}

/** Whether the plan has the app: its row lists apps, or none and then it has every app. */
export function planIncludesApp(plan: Pick<Billing.BillingPlan, 'apps'>, appCode: string): boolean {
  if (!plan.apps) return true;
  const code = normalizeAppCode(appCode);
  return plan.apps.some((app) => normalizeAppCode(app) === code);
}

/** The seat line on a plan card, e.g. "1 user" or "Up to 10 users". */
export function planSeatLine(plan: Pick<Billing.BillingPlan, 'slug' | 'maxMembers'>, copy: PlanCardCopy): string {
  const limit = planSeatLimit(plan);
  switch (limit.kind) {
    case 'exact':
      return copy.seatsOne;
    case 'upTo':
      return fillTemplate(copy.seatsUpTo, { count: limit.count });
    case 'unlimited':
      return copy.seatsUnlimited;
    case 'custom':
      return copy.seatsCustom;
  }
}

/**
 * The feature lines of a plan card: the derived seat line first, then (Free
 * only, the others say it in their description) what the plan includes of the
 * apps, then the storage its row states, then the storefront fee once the
 * install takes it, then the curated list.
 */
export function planCardFeatures(
  plan: Pick<Billing.BillingPlan, 'slug' | 'name' | 'maxMembers' | 'storefrontFeeBasisPoints' | 'fileStorageGbPerSeat'>,
  copy: PlanCardCopy,
  intlLocale = 'en',
): string[] {
  const lines = [planSeatLine(plan, copy)];
  if (resolvePlanKey(plan, PLAN_FEATURE_SLUGS) === 'free') lines.push(copy.allAppsIncluded);
  if (plan.fileStorageGbPerSeat) {
    lines.push(fillTemplate(copy.storagePerSeat, { size: formatStorageGb(plan.fileStorageGbPerSeat, intlLocale) }));
  }
  const fee = planStorefrontFeeLine(plan, copy, intlLocale);
  if (fee) lines.push(fee);
  return [...lines, ...formatPlanFeatures(plan)];
}

/** The seat cell of the comparison table: "1", "Up to 10", "Unlimited" or "Custom". */
export function planSeatCell(
  plan: Pick<Billing.BillingPlan, 'slug' | 'maxMembers'>,
  copy: { seatsOne: string; seatsUpTo: string; unlimited: string; custom: string },
): string {
  const limit = planSeatLimit(plan);
  switch (limit.kind) {
    case 'exact':
      return copy.seatsOne;
    case 'upTo':
      return fillTemplate(copy.seatsUpTo, { count: limit.count });
    case 'unlimited':
      return copy.unlimited;
    case 'custom':
      return copy.custom;
  }
}

type PlanPrices = Pick<Billing.BillingPlan, 'monthlyPrice' | 'yearlyPrice' | 'priceOnRequest'>;

/**
 * Per seat per year, in cents. A plan without a yearly price is twelve months
 * at the monthly price (no annual saving), the same rule app-api applies.
 */
export const yearlyPriceOf = (plan: Pick<Billing.BillingPlan, 'monthlyPrice' | 'yearlyPrice'>): number =>
  plan.yearlyPrice || plan.monthlyPrice * 12;

/** Whole-percent saving of annual over monthly billing, 0 when there is none. */
export function annualSavingPercent(plan: PlanPrices): number {
  if (plan.priceOnRequest || !plan.monthlyPrice) return 0;
  return Math.max(0, Math.round((1 - yearlyPriceOf(plan) / (plan.monthlyPrice * 12)) * 100));
}

/**
 * The saving the billing-cycle toggle advertises: the largest per-plan saving,
 * worded "up to" when the plans differ. `percent` 0 means nothing to advertise.
 */
export function annualSavingSummary(plans: PlanPrices[]): { percent: number; isRange: boolean } {
  const savings = plans.map(annualSavingPercent).filter((percent) => percent > 0);
  if (savings.length === 0) return { percent: 0, isRange: false };
  const max = Math.max(...savings);
  return { percent: max, isRange: savings.some((percent) => percent !== max) };
}
