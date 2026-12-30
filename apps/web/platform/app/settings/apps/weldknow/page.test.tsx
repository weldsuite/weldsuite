/** WeldKnow's settings: what is sent for each switch, and who may only look. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KnowAssistantSettings } from '@weldsuite/app-api-client/schemas/know-assistant';

const env = vi.hoisted(() => ({ manage: true, api: { settings: vi.fn(), updateSettings: vi.fn() } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => env.manage }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ knowAssistant: env.api }), useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => {
  const members = [{ userId: 'u2', name: 'Mira' }];
  return { useAskableMembers: () => members };
});

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import SettingsPage from './page';

const settings: KnowAssistantSettings = {
  tasks: { answerTeam: 'auto', keepFacts: 'auto', changePages: 'ask', writePages: 'ask' },
  people: { work: [], customers: [], office: [] },
  fallbackDays: 2,
  spaces: [
    { id: 'ks1', name: 'Handbook', icon: null, visibility: 'open', memberCount: 4, pageCount: 1, team: true, customers: false },
    { id: 'ks2', name: 'Prices', icon: '💶', visibility: 'closed', memberCount: 1, pageCount: 12, team: true, customers: true },
  ],
};

beforeEach(() => {
  env.manage = true;
  env.api.settings.mockReset().mockResolvedValue({ data: settings });
  env.api.updateSettings.mockReset().mockResolvedValue({ data: settings });
  toast.success.mockReset();
});

describe('WeldKnow settings', () => {
  it('switches a teamspace on for customers, and warns which ones they hear', async () => {
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    expect(await screen.findByText(/Customers hear what is on the pages of Prices:/)).toBeInTheDocument();
    expect(screen.getByText('1 page, everyone')).toBeInTheDocument();
    expect(screen.getByText('12 pages, 1 member')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Use “Handbook” for customers' }));
    await waitFor(() => expect(env.api.updateSettings).toHaveBeenCalledWith({ spaces: { ks1: { team: true, customers: true } } }));
    expect(toast.success).toHaveBeenCalledWith('Saved');
  });

  it('lets someone without the permission only look', async () => {
    env.manage = false;
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByRole('switch', { name: 'Use “Handbook” for customers' })).toBeDisabled();
  });
});
