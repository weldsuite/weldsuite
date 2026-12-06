/**
 * Usage limits in the platform (ADR BILL-017): a refusal's details reach the
 * store the limit dialog reads. How the API clients report a refusal is
 * tested in `@weldsuite/api-client` (`usage-limit.test.ts`), and the dialog
 * host's listening in `components/billing/usage-limit-dialog.test.tsx`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getDefaultStore } from 'jotai';
import { dismissUsageLimit, showUsageLimit, usageLimitAtom } from './usage-limit';

const details = {
  meter: 'emails',
  used: 3000,
  allowance: 3000,
  reason: 'plan_stops',
  period: '2026-12',
  resetsAt: '2027-01-01T00:00:00Z',
  topUp: false,
  upgrade: true,
};

afterEach(() => {
  dismissUsageLimit();
});

describe('showUsageLimit', () => {
  it('keeps parsed details for the dialog', () => {
    showUsageLimit(details);
    expect(getDefaultStore().get(usageLimitAtom)).toEqual(details);
    dismissUsageLimit();
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('drops details that do not parse', () => {
    showUsageLimit({ meter: 'emails' });
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('keeps the first refusal when the same meter is refused again', () => {
    showUsageLimit(details);
    const first = getDefaultStore().get(usageLimitAtom);
    showUsageLimit({ ...details, used: 3001 });
    expect(getDefaultStore().get(usageLimitAtom)).toBe(first);
    showUsageLimit({ ...details, meter: 'sign_requests' });
    expect(getDefaultStore().get(usageLimitAtom)?.meter).toBe('sign_requests');
  });
});
