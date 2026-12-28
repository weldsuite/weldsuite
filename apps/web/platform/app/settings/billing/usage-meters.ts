/**
 * What the Usage section and the limit-reached dialog say about a meter
 * (ADR BILL-017): its name, how much of the allowance is used, how full the
 * bar is. Pure, so both read the same words.
 */

import type { en } from '@weldsuite/i18n/locales/en';
import {
  PRICED_METERS,
  type PlanAllowances,
  type PlanMeterAllowance,
  type PlanMeterUsage,
} from '@weldsuite/app-api-client/schemas/plan-limits';
import { interpolate } from '@weldsuite/i18n/provider';

export type UsageMeterStrings = typeof en.settings.billing.usageMeters;

/** The bar turns amber from here, and red at 100. */
export const METER_WARN_PERCENT = 80;

/** A meter's name; a key this release has no name for is shown as it is. */
export function meterLabel(t: UsageMeterStrings, meter: string): string {
  const names: Record<string, string | undefined> = t.meters;
  return names[meter] ?? meter;
}

/** The small line under a meter's name ("including CRM sequences"), if it has one. */
export function meterHint(t: UsageMeterStrings, meter: string): string | null {
  const hints: Record<string, string | undefined> = t.meterHints;
  return hints[meter] ?? null;
}

/** How full the allowance is, 0 to 100; `null` for an unlimited meter. */
export function meterPercent(usage: Pick<PlanMeterUsage, 'used' | 'allowance'>): number | null {
  if (usage.allowance === null) return null;
  if (usage.allowance <= 0) return usage.used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((usage.used / usage.allowance) * 100)));
}

export type MeterTone = 'normal' | 'warn' | 'full';

export function meterTone(percent: number | null): MeterTone {
  if (percent === null) return 'normal';
  if (percent >= 100) return 'full';
  return percent >= METER_WARN_PERCENT ? 'warn' : 'normal';
}

/** "1,234 of 3,000", "1,234 · Unlimited", or "1,234" for a meter paid per minute, which without an allowance isn't free. */
export function formatMeterUsed(t: UsageMeterStrings, usage: Pick<PlanMeterUsage, 'meter' | 'used' | 'allowance'>, intl: string): string {
  const number = new Intl.NumberFormat(intl);
  if (usage.allowance === null && PRICED_METERS.has(usage.meter)) return number.format(usage.used);
  if (usage.allowance === null) return interpolate(t.usedUnlimited, { used: number.format(usage.used) });
  return interpolate(t.usedOf, { used: number.format(usage.used), allowance: number.format(usage.allowance) });
}

/** "Then 5 tokens per 100": what a block past the allowance costs, for a plan that spends instead of stopping. */
export function formatThenTokens(
  t: UsageMeterStrings,
  meter: string,
  allowances: Pick<PlanAllowances, 'pastAllowance' | 'meters'> | undefined,
  intl: string,
): string | null {
  // Their price is the call's or the minute's own, not the plan's block price.
  if (allowances?.pastAllowance !== 'spend' || PRICED_METERS.has(meter)) return null;
  const entry: PlanMeterAllowance | undefined = allowances.meters.find((row) => row.meter === meter);
  if (!entry || entry.tokensPerBlock <= 0) return null;
  const number = new Intl.NumberFormat(intl);
  return interpolate(t.thenTokens, { tokens: number.format(entry.tokensPerBlock), block: number.format(entry.block) });
}

/** The line under a meter that is only counted for now; `null` once the plan's rules apply. */
export function meterModeNote(t: UsageMeterStrings, usage: Pick<PlanMeterUsage, 'meter' | 'mode'>): string | null {
  if (usage.mode !== 'shadow') return null;
  return PRICED_METERS.has(usage.meter) ? t.pricedNote : t.shadowNote;
}

/** "December 2026" for the month the usage was counted in (UTC, like the meters). */
export function formatUsagePeriod(start: string, intl: string): string {
  const date = new Date(start);
  if (Number.isNaN(date.getTime())) return start;
  return new Intl.DateTimeFormat(intl, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** "1 January 2027" for the moment the allowance starts again (UTC). */
export function formatResetDate(value: string, intl: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(intl, { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}
