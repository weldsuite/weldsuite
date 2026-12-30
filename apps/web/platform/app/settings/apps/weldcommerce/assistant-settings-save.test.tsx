import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CommerceAssistantSettings } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const client = vi.hoisted(() => ({
  get: vi.fn(),
  getRaw: vi.fn(),
  post: vi.fn(),
  postForm: vi.fn(),
  postBinary: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const env = vi.hoisted(() => ({ allowed: [] as string[], toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/i18n/provider', async () => (await import('@/app/weldcommerce/test/setup')).i18nMock());
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: (key: string) => env.allowed.includes(key) }) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({ useAskableMembers: () => [{ userId: 'user_1', name: 'Kim' }] }));
vi.mock('sonner', () => ({ toast: env.toast }));

import { AssistantSettings } from './assistant-settings';

const settings: CommerceAssistantSettings = {
  tasks: { paymentLinks: 'ask', goodCustomers: 'ask', shopAssistant: 'ask' },
  limits: { overLimit: 10 },
  people: { orders: [], products: [], shop: [] },
  fallbackDays: 4,
};

function show() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssistantSettings />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  env.allowed = ['commerce_settings:read', 'commerce_settings:update'];
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  client.get.mockReset().mockResolvedValue({ data: settings });
  client.patch.mockReset().mockImplementation(async (_path: string, patch: Partial<CommerceAssistantSettings>) => ({ data: { ...settings, ...patch } }));
});

describe('saving what the assistant may do', () => {
  it('saves another limit when the field is left, but not one out of range', async () => {
    show();
    const field = await screen.findByLabelText('How far over the limit (%)');
    for (const value of ['', '80', '10']) {
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    }
    expect(client.patch).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '15' } });
    fireEvent.blur(field);
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/commerce-assistant/settings', { limits: { overLimit: 15 } }));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Saved.'));
    expect(await screen.findByText(/Up to 15% over/)).toBeInTheDocument();
  });

  it('saves who gets the questions', async () => {
    show();
    await userEvent.click(await screen.findByRole('combobox', { name: 'About orders and customers' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kim' }));
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/commerce-assistant/settings', { people: { orders: ['user_1'] } }));
  });

  it('keeps an unusual number of days in the choice, in order', async () => {
    show();
    (await screen.findByRole('combobox', { name: 'Nobody answers for' })).focus();
    await userEvent.keyboard('{Enter}');
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['The same day', '1 day', '2 days', '3 days', '4 days', '5 days', '7 days']);
    await userEvent.click(options[0]);
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/commerce-assistant/settings', { fallbackDays: 0 }));
  });

  it('says why a choice was not saved, and does not show it as chosen', async () => {
    client.patch.mockRejectedValueOnce(new Error('Only an admin may do this.'));
    show();
    const [first] = await screen.findAllByRole('radio', { name: 'Just do it' });
    await userEvent.click(first);
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('Only an admin may do this.'));
    expect(first).not.toBeChecked();
  });
});

describe('reading what the assistant may do', () => {
  it('shows nothing, and asks nothing, without permission', () => {
    env.allowed = [];
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
    expect(client.get).not.toHaveBeenCalled();
  });

  it('offers to try again when it cannot be loaded', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText('These settings could not be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByLabelText('How far over the limit (%)')).toBeInTheDocument();
  });
});
