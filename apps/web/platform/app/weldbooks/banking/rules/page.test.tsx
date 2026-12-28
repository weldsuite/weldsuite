import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';

const env = vi.hoisted(() => ({ rules: [] as unknown[] }));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useReconciliationRules: () => ({ data: { data: env.rules }, isLoading: false }),
  useDeleteReconciliationRule: () => ({ mutate: vi.fn(), isPending: false }),
  useAccountingAccounts: () => ({ data: { data: [] } }),
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatDateTime: (value: string) => value }),
}));
vi.mock('@/components/accounting/reconciliation-rule-form-dialog', () => ({ ReconciliationRuleFormDialog: () => null }));

import ReconciliationRulesPage from './page';
import { renderWithProviders } from '../components/test-utils';

describe('Bank rules page', () => {
  it('sums up what a rule matches and what it fills in', () => {
    env.rules = [
      { id: 'r1', name: 'Hosting', matchMode: 'any', conditions: [{}, {}], actions: { taxRateId: 'tr', contactId: 'ct' }, isActive: true, priority: 1 },
    ];
    renderWithProviders(<ReconciliationRulesPage />);
    expect(screen.getByText('2 conditions — any must match')).toBeInTheDocument();
    expect(screen.getByText('tax · contact')).toBeInTheDocument();
  });
});
