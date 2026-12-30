import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ allowed: new Set<string>(), update: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('@/app/weldcommerce/test/setup')).i18nMock());
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: (key: string) => env.allowed.has(key) }) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({ useAskableMembers: () => [] }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  useCommerceAssistantSettings: () => ({
    data: {
      tasks: { paymentLinks: 'ask', goodCustomers: 'ask', shopAssistant: 'ask' },
      limits: { overLimit: 10 },
      people: { orders: [], products: [], shop: [] },
      fallbackDays: 1,
    },
    isError: false,
  }),
  useUpdateCommerceAssistantSettings: () => ({ mutate: env.update }),
}));

import { AssistantSettings } from './assistant-settings';

describe('what the WeldCommerce assistant may do', () => {
  it('saves a choice at once', async () => {
    env.allowed = new Set(['commerce_settings:read', 'commerce_settings:update']);
    render(<AssistantSettings />);
    await userEvent.click(screen.getAllByRole('radio', { name: 'Just do it' })[0]);
    expect(env.update).toHaveBeenCalledWith({ tasks: { paymentLinks: 'auto' } }, expect.anything());
  });

  it('only shows the choices to a member who may not change them', () => {
    env.allowed = new Set(['commerce_settings:read']);
    render(<AssistantSettings />);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getAllByText('Ask me').length).toBeGreaterThan(0);
  });
});
