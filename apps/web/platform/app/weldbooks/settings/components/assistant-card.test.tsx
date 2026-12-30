import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  allowed: new Set<string>(),
  save: vi.fn(),
  forget: vi.fn(),
  rules: [] as unknown[],
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => env.allowed.has(permission) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({
  useAskableMembers: () => [
    { userId: 'user_mila', name: 'Mila Jansen' },
    { userId: 'user_sam', name: 'Sam de Vries' },
  ],
}));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useReconciliationRules: () => ({ data: { data: env.rules } }),
  useDeleteReconciliationRule: () => ({ mutate: env.forget, isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldbooks-receipts-queries', () => ({ isSepaBatchesAvailable: () => true }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (amount: number | string) => `€${Number(amount).toLocaleString('en')}`,
    formatDate: (date: string) => date,
    today: () => '2027-01-11',
  }),
}));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  useAssistantSettings: () => ({
    data: {
      entityId: 'ent_1',
      tasks: { matchDocuments: 'auto', applyRules: 'auto', transfers: 'ask', taxPayments: 'auto' },
      people: { sales: [], purchases: ['user_mila'], bank: [] },
      fallbackDays: 2,
      twoPeopleFrom: null,
      keepAtLeast: null,
    },
    isError: false,
  }),
  useUpdateAssistantSettings: () => ({ mutate: env.save }),
}));

import { renderWithProviders } from '../../banking/components/test-utils';
import { AssistantCard } from './assistant-card';

describe('What I may do', () => {
  beforeEach(() => {
    env.allowed = new Set(['accounts:update', 'banking:delete']);
    env.rules = [{ id: 'rule_1', name: 'Adobe', matchCount: 4 }];
    env.save.mockReset();
    env.forget.mockReset();
  });

  it('saves a task as it is switched', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssistantCard vatPayments />);
    const task = screen.getByRole('group', { name: 'Link payments to invoices and bills' });
    await user.click(within(task).getByRole('radio', { name: 'After your yes' }));
    expect(env.save.mock.lastCall?.[0]).toEqual({ tasks: { matchDocuments: 'ask' } });
  });

  it('offers VAT payments only where they are recognised; paying and filing always ask', () => {
    renderWithProviders(<AssistantCard vatPayments={false} />);
    expect(screen.queryByText('Book your VAT payments')).not.toBeInTheDocument();
    expect(screen.getAllByText('Always asks you')).toHaveLength(2);
  });

  it('sets the amount from which a second person says yes', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssistantCard vatPayments />);
    expect(screen.getByRole('combobox', { name: 'Keep in the bank' })).toHaveTextContent('No minimum');
    // The keyboard: jsdom has no pointer capture, which the select's trigger needs.
    screen.getByRole('combobox', { name: 'Ask a second person from' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('option', { name: /1,000/ }).focus();
    await user.keyboard('{Enter}');
    expect(env.save.mock.lastCall?.[0]).toEqual({ twoPeopleFrom: 1000 });
  });

  it('forgets what it was taught', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssistantCard vatPayments />);
    expect(screen.getByText('Used 4 times')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Forget Adobe' }));
    expect(env.forget.mock.lastCall?.[0]).toBe('rule_1');
  });

  it('chooses who gets the questions about an area', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AssistantCard vatPayments />);
    await user.click(screen.getByRole('combobox', { name: 'Money that goes out' }));
    await user.click(await screen.findByRole('option', { name: /Sam de Vries/ }));
    expect(env.save.mock.lastCall?.[0]).toEqual({ people: { purchases: ['user_mila', 'user_sam'] } });
  });

  it('shows the choices without controls to who may not change them', () => {
    env.allowed = new Set();
    renderWithProviders(<AssistantCard vatPayments />);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Forget/ })).not.toBeInTheDocument();
  });
});
