import { adminCopy } from './i18n';

/**
 * Copy for plan billing on Mollie (the Kubernetes editions, ADR BILL-014) on
 * the workspace billing tab: `admin.mollieBilling` in @weldsuite/i18n, in the
 * console's language (`{placeholder}` filled by `fill()` from ./i18n).
 */
export function mollieBillingCopy() {
  return adminCopy().mollieBilling;
}

export type MollieBillingCopy = ReturnType<typeof mollieBillingCopy>;

/** An activity log label for a Mollie billing action, or null when it isn't one. */
export function mollieActionLabel(action: string): string | null {
  return mollieBillingCopy().activity[action] ?? null;
}
