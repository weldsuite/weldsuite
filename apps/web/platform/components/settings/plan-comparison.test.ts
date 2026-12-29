import { describe, expect, it } from 'vitest';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import { statedLimitRow } from './plan-comparison';

const plan = (over: Partial<Billing.BillingPlan>) => over as Billing.BillingPlan;
const row = (plans: Billing.BillingPlan[]) =>
  statedLimitRow('storage', 'Storage', plans, 'Custom', (p) => p.fileStorageGbPerSeat, (gb) => `${gb} GB`);

describe('statedLimitRow', () => {
  it('shows what each plan states, and Custom for a plan on request', () => {
    const plans = [plan({ fileStorageGbPerSeat: 5 }), plan({ fileStorageGbPerSeat: null }), plan({ requiresContact: true })];
    expect(row(plans)).toEqual([{ key: 'storage', label: 'Storage', cells: ['5 GB', '', 'Custom'] }]);
  });

  it('is left out when no plan states the limit', () => {
    expect(row([plan({}), plan({ requiresContact: true })])).toEqual([]);
  });
});
