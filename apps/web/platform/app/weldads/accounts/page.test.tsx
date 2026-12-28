import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ disconnect: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: env.success, error: env.error } }));
vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  useWeldAdsConnections: () => ({ data: [{ id: 'adc_1', platform: 'facebook' }], isLoading: false }),
  useWeldAdsAccounts: () => ({ data: [{ id: 'ada_1', name: 'Shop', platformAccountId: '1001', isSelected: true }], isLoading: false }),
  useUpdateWeldAdsAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteWeldAdsConnection: () => ({ mutateAsync: env.disconnect, isPending: false }),
}));

import WeldAdsAccountsPage from './page';

beforeEach(() => {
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
