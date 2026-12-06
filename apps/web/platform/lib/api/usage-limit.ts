/**
 * Usage limits for the platform's API clients (ADR BILL-017). Every client
 * passes `reportUsageLimit` as `onUsageLimit`: when a metered action is
 * refused with 402 `USAGE_LIMIT_REACHED`, the details land in this store and
 * the mounted `UsageLimitDialogHost` tells the person. The request itself
 * still rejects, so the caller's own error handling runs.
 */

import { atom, getDefaultStore } from 'jotai';
import { usageLimitReachedSchema, type UsageLimitReached } from '@weldsuite/app-api-client/schemas/plan-limits';

/** The refusal the dialog shows; `null` while there is none. */
export const usageLimitAtom = atom<UsageLimitReached | null>(null);

/** The clients' `onUsageLimit`: keeps the details for the dialog. Details that don't parse are dropped. */
export function reportUsageLimit(details: unknown): void {
  const parsed = usageLimitReachedSchema.safeParse(details);
  if (!parsed.success) return;
  const store = getDefaultStore();
  const current = store.get(usageLimitAtom);
  // The same meter refused again while the dialog is open changes nothing.
  if (current?.meter === parsed.data.meter && current.period === parsed.data.period) return;
  store.set(usageLimitAtom, parsed.data);
}

/** Closes the dialog. */
export function dismissUsageLimit(): void {
  getDefaultStore().set(usageLimitAtom, null);
}
