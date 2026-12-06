/**
 * Usage limits in the platform (ADR BILL-017). Every API client
 * `@weldsuite/api-client` builds reports a metered action refused with 402
 * `USAGE_LIMIT_REACHED` to its `onUsageLimitReached` listeners. The mounted
 * `UsageLimitDialogHost` listens with `showUsageLimit`, which keeps the details
 * in this store for the dialog. The request itself still rejects, so the
 * caller's own error handling runs.
 */

import { atom, getDefaultStore } from 'jotai';
import { usageLimitReachedSchema, type UsageLimitReached } from '@weldsuite/app-api-client/schemas/plan-limits';

/** The refusal the dialog shows; `null` while there is none. */
export const usageLimitAtom = atom<UsageLimitReached | null>(null);

/** Keeps a refusal's details for the dialog. Details that don't parse are dropped. */
export function showUsageLimit(details: unknown): void {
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
