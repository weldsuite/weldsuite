import { useQuery } from '@tanstack/react-query';
import { accountingApi } from '@/lib/api/domains/weldbooks';
import { accountingKeys } from './use-accounting-queries';

// Under ['accounting', ...], so switching the accounting entity resets it with the rest of the entity's data.
export const dueDatesKeys = {
  all: [...accountingKeys.all, 'due-dates'] as const,
  within: (days: number) => [...dueDatesKeys.all, days] as const,
};

/** Invoices due, VAT returns and US tax deadlines of the accounting entity in use, from today through `days` ahead. */
export function useAccountingDueDates(days: number, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: dueDatesKeys.within(days),
    queryFn: async () => (await accountingApi.getDueDates(days)).data,
    enabled: options.enabled ?? true,
  });
}
