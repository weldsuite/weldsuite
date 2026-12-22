/** A project's budget as its form fields hold it. */
export interface BudgetForm {
  amount: string;
  hours: string;
  currency: string;
}

export const EMPTY_BUDGET: BudgetForm = { amount: '', hours: '', currency: 'EUR' };

/** Up to 13 digits and two decimals (`numeric(18,2)`), with a point or a comma. */
const DECIMAL = /^\d{1,13}([.,]\d{1,2})?$/;

/** The field as the API takes it: `null` when empty. */
function budgetNumber(text: string): string | null {
  const value = text.trim();
  return value === '' ? null : value.replace(',', '.');
}

/** Which number fields hold text that is not an amount. */
export function budgetErrors(form: BudgetForm): { amount: boolean; hours: boolean } {
  const invalid = (text: string) => text.trim() !== '' && !DECIMAL.test(text.trim());
  return { amount: invalid(form.amount), hours: invalid(form.hours) };
}

/** The budget of a new project: only what was filled in, the currency only with an amount. */
export function newProjectBudget(form: BudgetForm) {
  const amount = budgetNumber(form.amount);
  const hours = budgetNumber(form.hours);
  return {
    ...(amount === null ? {} : { budgetedAmount: amount, budgetCurrency: form.currency }),
    ...(hours === null ? {} : { budgetedHours: hours }),
  };
}

/** The values a baseline has agreed, which only an approved change request moves (FLOW-012). */
export interface BudgetLocks {
  amount: boolean;
  hours: boolean;
  currency: boolean;
}

interface BaselineBudget {
  version: number;
  snapshot?: { budgetedAmount?: string | null; budgetedHours?: string | null; budgetCurrency?: string | null } | null;
}

/** What the newest baseline holds a value for; nothing is locked without a baseline. */
export function budgetLocks(baselines: readonly BaselineBudget[]): BudgetLocks {
  const latest = [...baselines].sort((a, b) => b.version - a.version)[0]?.snapshot;
  return {
    amount: latest?.budgetedAmount != null,
    hours: latest?.budgetedHours != null,
    currency: latest?.budgetCurrency != null,
  };
}

/** The PATCH of the settings form: an emptied field clears, a locked one is left out. */
export function budgetUpdate(form: BudgetForm, locks: BudgetLocks) {
  return {
    ...(locks.amount ? {} : { budgetedAmount: budgetNumber(form.amount) }),
    ...(locks.hours ? {} : { budgetedHours: budgetNumber(form.hours) }),
    ...(locks.currency ? {} : { budgetCurrency: form.currency }),
  };
}

/** A stored `numeric` ("25000.00") as the field shows it. */
export function budgetFieldValue(stored: string | number | null | undefined): string {
  return stored === null || stored === undefined || stored === '' ? '' : String(Number(stored));
}
