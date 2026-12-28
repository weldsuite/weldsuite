import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  disconnect: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  connections: [] as object[],
  accounts: [] as object[],
}));

vi.mock('sonner', () => ({ toast: { success: env.success, error: env.error } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  isAddedByHand: (account: { id: string; platformAccountId: string }) => account.platformAccountId === account.id,
  useWeldAdsConnections: () => ({ data: env.connections, isLoading: false }),
  useWeldAdsAccounts: () => ({ data: env.accounts, isLoading: false }),
  useUpdateWeldAdsAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateWeldAdsAccount: () => ({ mutateAsync: env.create, isPending: false }),
  useDeleteWeldAdsAccount: () => ({ mutateAsync: env.remove, isPending: false }),
  useDeleteWeldAdsConnection: () => ({ mutateAsync: env.disconnect, isPending: false }),
}));

import WeldAdsAccountsPage from './page';

beforeEach(() => {
  env.connections = [{ id: 'adc_1', platform: 'facebook', metaUserId: '7' }];
  env.accounts = [{ id: 'ada_1', connectionId: 'adc_1', name: 'Shop', platformAccountId: '1001', isSelected: true }];
  env.create.mockReset().mockResolvedValue({ id: 'ada_2' });
  env.remove.mockReset().mockResolvedValue(undefined);
  env.disconnect.mockReset().mockResolvedValue(undefined);
  env.success.mockReset();
  env.error.mockReset();
});

describe('WeldAds: disconnect', () => {
  it('says what is deleted and does nothing until it is confirmed', async () => {
    const user = userEvent.setup();
    render(<WeldAdsAccountsPage />);
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = screen.getByRole('dialog', { name: 'Disconnect the ad platform?' });
    expect(dialog.textContent).toContain('every campaign');
    expect(env.disconnect).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(env.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects once confirmed and says so', async () => {
    const user = userEvent.setup();
    render(<WeldAdsAccountsPage />);
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(env.disconnect).toHaveBeenCalledWith('adc_1');
    await waitFor(() => expect(env.success).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the question open when it fails', async () => {
    env.disconnect.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    render(<WeldAdsAccountsPage />);
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(env.error).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('WeldAds: ad accounts added by hand', () => {
  beforeEach(() => {
    env.connections = [{ id: 'adc_2', platform: 'google' }];
    env.accounts = [{ id: 'ada_9', connectionId: 'adc_2', name: 'Search', platformAccountId: 'ada_9', currency: 'EUR', isSelected: true }];
  });

  it('can be added when there are none', async () => {
    env.connections = [];
    env.accounts = [];
    const user = userEvent.setup();
    render(<WeldAdsAccountsPage />);
    await user.click(screen.getByRole('button', { name: 'Add ad account' }));
    await user.click(screen.getByRole('button', { name: 'Add ad account' }));
    expect(await screen.findByText('Enter a name for the ad account.')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Platform'), 'google');
    await user.type(screen.getByLabelText('Account name'), 'Search');
    await user.click(screen.getByRole('button', { name: 'Add ad account' }));
    await waitFor(() => expect(env.create).toHaveBeenCalledWith({ platform: 'google', name: 'Search', currency: 'EUR' }));
  });

  it('show their platform and currency, and have nothing to disconnect', () => {
    render(<WeldAdsAccountsPage />);
    expect(screen.getByText('Google Ads · EUR')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it('are removed once that is confirmed', async () => {
    const user = userEvent.setup();
    render(<WeldAdsAccountsPage />);
    await user.click(screen.getByRole('button', { name: 'Remove ad account: Search' }));
    expect(screen.getByRole('dialog', { name: 'Remove Search?' }).textContent).toContain('every campaign');
    expect(env.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Remove ad account' }));
    expect(env.remove).toHaveBeenCalledWith('ada_9');
  });
});
