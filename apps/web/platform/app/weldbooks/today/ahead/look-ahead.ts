/**
 * The bank balance of the coming days, with and without something the person
 * wants to try. Pure functions over what the server says is going to happen.
 */
import type { ForecastEvent, WhatIf } from '@/lib/api/domains/weldbooks-assistant';

export type Plan = Extract<WhatIf, { kind: 'monthly' | 'once' }>;
export type Late = Extract<WhatIf, { kind: 'late' }>;

export interface BalanceDay {
  date: string;
  balance: number;
}

/** What the plan adds; the label is the person's own. */
export interface AheadEvent extends Omit<ForecastEvent, 'kind'> {
  kind: ForecastEvent['kind'] | 'plan';
}

function toDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function addDays(day: string, days: number): string {
  const date = toDate(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The same day `months` later, or the month's last day when it has none. */
export function addMonths(day: string, months: number): string {
  const date = toDate(day);
  const wanted = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(wanted, date.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

/** The invoices of the late customer, or of every customer, that many days later. */
export function payLate(events: readonly ForecastEvent[], late: Late | null): ForecastEvent[] {
  if (!late) return [...events];
  return events.map((event) => {
    const theirs = event.kind === 'invoice' && (late.contactId === null || event.contactId === late.contactId);
    return theirs ? { ...event, date: addDays(event.date, late.days) } : event;
  });
}

/** The plan's payments up to `until`. */
export function planEvents(plan: Plan | null, until: string): AheadEvent[] {
  if (!plan) return [];
  const out: AheadEvent[] = [];
  for (let month = 0; ; month += 1) {
    const date = addMonths(plan.from, month);
    if (date > until) break;
    out.push({ date, amount: plan.amount, kind: 'plan', label: plan.label, id: null, contactId: null });
    if (plan.kind === 'once') break;
  }
  return out;
}

/** What happens up to `until`, in order. */
export function inOrder(events: readonly AheadEvent[], until: string): AheadEvent[] {
  return events.filter((event) => event.date <= until).sort((a, b) => a.date.localeCompare(b.date));
}

/** The balance at the end of every day, counted in cents. */
export function balances(start: string, today: string, until: string, events: readonly AheadEvent[]): BalanceDay[] {
  const perDay = new Map<string, number>();
  for (const event of events) {
    perDay.set(event.date, (perDay.get(event.date) ?? 0) + Math.round(Number(event.amount) * 100));
  }
  const out: BalanceDay[] = [];
  let cents = Math.round(Number(start) * 100);
  for (let day = today; day <= until; day = addDays(day, 1)) {
    cents += perDay.get(day) ?? 0;
    out.push({ date: day, balance: cents / 100 });
  }
  return out;
}

/** The day with the least in the bank; the first of them. */
export function lowest(days: readonly BalanceDay[]): BalanceDay {
  return days.reduce((least, day) => (day.balance < least.balance ? day : least), days[0]!);
}

export type Verdict = 'short' | 'tight' | 'enough';

export function verdict(least: number, keepAtLeast: number | null): Verdict {
  if (least < 0) return 'short';
  return keepAtLeast !== null && least < keepAtLeast ? 'tight' : 'enough';
}

/** Another first month for a plan: the month it starts in now, and the ones around it. */
export function otherStarts(first: string, chosen: string): string[] {
  return [0, 1, 2].map((months) => addMonths(first, months)).filter((day) => day !== chosen);
}

/** The customer who still owes the most, to try a late payment with. */
export function largestCustomer(events: readonly ForecastEvent[]): { contactId: string; name: string } | null {
  const owed = new Map<string, { name: string; total: number }>();
  for (const event of events) {
    if (event.kind !== 'invoice' || !event.contactId) continue;
    const known = owed.get(event.contactId);
    owed.set(event.contactId, { name: event.label, total: (known?.total ?? 0) + Number(event.amount) });
  }
  const [first] = [...owed].sort(([, a], [, b]) => b.total - a.total);
  return first ? { contactId: first[0], name: first[1].name } : null;
}
