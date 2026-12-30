/** "What I may do": every choice is saved at once, and only by a person who may. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StashAssistantSettings } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({ denied: new Set<string>(), api: { settings: vi.fn(), updateSettings: vi.fn() } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({ useAskableMembers: () => [{ userId: 'u1', name: 'Joris' }, { userId: 'u2', name: 'Lena' }] }));

import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { AssistantSection } from './assistant-section';

polyfillRadixSelect();

const settings: StashAssistantSettings = {
  tasks: { smallCounts: 'ask', oldestFirst: 'auto' }, limits: { countValue: 25 }, people: { stock: ['u1'], buying: [], shipping: [] }, fallbackDays: 2, currency: 'EUR',
};

async function open(over: Partial<StashAssistantSettings> = {}) {
  env.api.settings.mockResolvedValue({ data: { ...settings, ...over } });
  env.api.updateSettings.mockResolvedValue({ data: { ...settings, ...over } });
  renderWithProviders(<AssistantSection />);
  await screen.findByRole('heading', { name: 'What I may do' });
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  [env.api.settings, env.api.updateSettings, toast.success, toast.error].forEach((mock) => mock.mockReset());
});

describe('AssistantSection', () => {
  it('lets a rule work alone', async () => {
    const user = await open();
    const task = within(screen.getByRole('group', { name: 'Write off small differences after a count' }));
    expect(task.getByRole('radio', { name: 'Ask me' })).toBeChecked();
    await user.click(task.getByRole('radio', { name: 'Just do it' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved'));
    expect(env.api.updateSettings).toHaveBeenCalledWith({ tasks: { smallCounts: 'auto' } });
    expect(screen.getByText('Up to €25.00 per product')).toBeInTheDocument();
    expect(screen.getByText('Write off more than €25.00')).toBeInTheDocument();
  });

  it('saves a new limit when the field is left, and nothing it cannot use', async () => {
    const user = await open();
    const limit = screen.getByRole('spinbutton', { name: /Up to, per product/ });
    for (const value of ['25', '5000']) {
      await user.clear(limit);
      await user.type(limit, value);
      await user.tab();
    }
    await user.clear(limit);
    await user.tab();
    expect(env.api.updateSettings).not.toHaveBeenCalled();
    await user.type(limit, '40');
    await user.tab();
    await waitFor(() => expect(env.api.updateSettings).toHaveBeenCalledWith({ limits: { countValue: 40 } }));
  });

  it('chooses who gets the questions about an area', async () => {
    const user = await open();
    const area = (label: string) => screen.getAllByRole('listitem').find((item) => item.textContent?.startsWith(label));
    expect(area('About stock and counts')).toHaveTextContent('Joris');
    expect(area('About buying')).toHaveTextContent('Everyone');
    await user.click(screen.getByRole('combobox', { name: 'About buying' }));
    await user.click(await screen.findByRole('option', { name: 'Lena' }));
    await waitFor(() => expect(env.api.updateSettings).toHaveBeenCalledWith({ people: { buying: ['u2'] } }));
  });

  it('chooses when a question goes to everyone, also from a number that is not in the list', async () => {
    const user = await open({ fallbackDays: 4 });
    const fallback = screen.getByRole('combobox', { name: 'Nobody answers' });
    expect(fallback).toHaveTextContent('Ask everyone after 4 days');
    await user.click(fallback);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Ask everyone at once', 'Ask everyone after 1 day', ...[2, 3, 4, 5, 7].map((days) => `Ask everyone after ${days} days`),
    ]);
    await user.click(screen.getByRole('option', { name: 'Ask everyone at once' }));
    await waitFor(() => expect(env.api.updateSettings).toHaveBeenCalledWith({ fallbackDays: 0 }));
  });

  it('says why a choice was not saved', async () => {
    const user = await open();
    env.api.updateSettings.mockRejectedValue(new Error('Not allowed'));
    await user.click(within(screen.getByRole('group', { name: 'Send older stock out first' })).getByRole('radio', { name: 'Ask me' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save this', { description: 'Not allowed' }));
  });

  it('only shows the choices to a person who may not make them', async () => {
    env.denied = new Set(['inventory:manage']);
    await open();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText('Just do it')).toBeInTheDocument();
    expect(screen.getByText('Ask me')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton')).toBeDisabled();
    screen.getAllByRole('combobox').forEach((field) => expect(field).toBeDisabled());
  });

  it('tries again after a failed load', async () => {
    env.api.settings.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: settings });
    renderWithProviders(<AssistantSection />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'What I may do' })).toBeInTheDocument();
  });
});
