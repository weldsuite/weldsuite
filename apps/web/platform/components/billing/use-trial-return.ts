import { useCallback, useEffect, useState } from 'react';
import {
  isBillingCheckoutId,
  readCheckoutReturn,
  withoutCheckoutParams,
} from '@/app/settings/billing/credit-checkout-return';
import { TRIAL_START_WAIT_MS } from './trial-gate';

/** The plan-billing checkout (`?checkout=bpy_…`) the page was opened with, if any. */
function billingCheckoutInUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const found = readCheckoutReturn(window.location.search);
  return found?.checkoutId && isBillingCheckoutId(found.checkoutId) ? found.checkoutId : null;
}

/**
 * Coming back from Mollie's card step (`?checkout=bpy_…`) while the workspace
 * has not got its trial yet. The trial starts when the webhook settles the
 * payment, so the caller polls until it has.
 *
 * The URL is left alone: once the trial has started the gate goes away, and
 * the billing page Mollie returned to shows how the checkout ended (and strips
 * the parameters), as it does for every other plan checkout. A return from any
 * other checkout is the billing page's alone: the caller calls `dismiss` as
 * soon as the workspace turns out not to be waiting for a trial.
 */
export function useTrialReturn() {
  const [checkoutId, setCheckoutId] = useState<string | null>(billingCheckoutInUrl);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!checkoutId) return;
    const timer = window.setTimeout(() => setWaitedTooLong(true), TRIAL_START_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [checkoutId, attempt]);

  /** Not a trial return (or the trial has started): stop waiting, leave the URL to the billing page. */
  const dismiss = useCallback(() => {
    setCheckoutId(null);
    setWaitedTooLong(false);
  }, []);

  /** The card step failed and the person tries again: back to the plan choice, without the old checkout in the URL. */
  const clear = useCallback(() => {
    if (readCheckoutReturn(window.location.search)) {
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${withoutCheckoutParams(window.location.search)}${window.location.hash}`,
      );
    }
    setCheckoutId(null);
    setWaitedTooLong(false);
  }, []);

  /** Waits another round after the wait ran out. */
  const waitAgain = useCallback(() => {
    setWaitedTooLong(false);
    setAttempt((n) => n + 1);
  }, []);

  return { checkoutId, trialReturn: checkoutId ? { checkoutId } : null, waitedTooLong, dismiss, clear, waitAgain };
}
