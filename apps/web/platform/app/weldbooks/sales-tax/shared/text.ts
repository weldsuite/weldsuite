/**
 * Small text helpers shared by the Sales Tax Center screens: `{name}`
 * placeholders in translations and the wording of a due date countdown.
 */

import type { PluralForms } from '@weldsuite/i18n/plural';

/** Replaces each `{name}` in a translation with its value. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replaceAll(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

/** Picks the plural form of a translation for a count: `plural` from `useI18n()`. */
export type PluralPicker = (count: number, forms: PluralForms) => string;

export interface DueTexts {
  inDays: string;
  tomorrow: string;
  today: string;
  overdue: PluralForms;
}

/** "Due in 5 days", "Due today", "3 days overdue" for the days until a due date (negative once past). */
export function dueCountdown(texts: DueTexts, daysUntilDue: number, pickPlural: PluralPicker): string {
  if (daysUntilDue > 1) return fill(texts.inDays, { count: daysUntilDue });
  if (daysUntilDue === 1) return texts.tomorrow;
  if (daysUntilDue === 0) return texts.today;
  return pickPlural(Math.abs(daysUntilDue), texts.overdue);
}

export type DueTone = 'overdue' | 'soon' | 'later';

/** How urgent a due date is: past, within two weeks, or further out. */
export function dueTone(daysUntilDue: number): DueTone {
  if (daysUntilDue < 0) return 'overdue';
  return daysUntilDue <= 14 ? 'soon' : 'later';
}

/**
 * The jurisdiction code to show next to a jurisdiction's name. A jurisdiction
 * without a code of its own is stored under its internal id (`stj_...`); that
 * is a database key, not something to print, so it shows nothing.
 */
export function visibleJurisdictionCode(code: string | null | undefined): string | null {
  const trimmed = code?.trim();
  if (!trimmed || /^stj_/i.test(trimmed)) return null;
  return trimmed;
}

/** Whole cents of a dollar amount: money is compared in cents so 0.1 + 0.2 equals 0.3. */
export function toCents(value: number): number {
  return Math.round(value * 100);
}

export function sameAmount(a: number, b: number): boolean {
  return toCents(a) === toCents(b);
}

/** Whole days from today to a `YYYY-MM-DD` date (negative once past), counted by calendar day. */
export function daysUntil(day: string, now: Date = new Date()): number {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const target = Date.UTC(year, month - 1, date);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86_400_000);
}
