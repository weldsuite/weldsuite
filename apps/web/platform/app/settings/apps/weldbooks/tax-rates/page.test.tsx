import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  remove: vi.fn(),
  refetch: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  // What the Admin role holds of the settings keys.
  can: ['settings:read', 'settings:update'],
  isError: false,
}));
const rates = [
  { id: 'txr_1', name: 'BTW Hoog 21%', rate: '21.0000', type: 'both', isActive: true, isDefault: true },
  { id: 'txr_2', name: 'BTW Oud 19%', rate: '19.0000', type: 'sales', isActive: false, isDefault: false },
];

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => mocks.can.includes(key) }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/weldbooks/use-jurisdiction', () => ({
  useCurrentJurisdiction: () => ({ entity: { id: 'ent_1' }, code: 'NL' }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingTaxRates: () => ({ data: { data: rates }, isLoading: false, isError: mocks.isError, refetch: mocks.refetch }),
  useUpdateTaxRate: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteTaxRate: () => ({ mutateAsync: mocks.remove, isPending: false }),
  useCreateTaxRate: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import TaxRatesPage from './page';

describe('tax rates settings', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.can = ['settings:read', 'settings:update'];
    mocks.isError = false;
  });

  const rowAction = async (user: ReturnType<typeof userEvent.setup>, name: string, row = 0) => {
    await user.click(screen.getAllByRole('button', { name: 'Open row actions' })[row]);
    await user.click(await screen.findByRole('menuitem', { name }));
  };

  it('offers to deactivate a rate that is used by bookings', async () => {
    mocks.remove.mockRejectedValueOnce(Object.assign(new Error('used'), { status: 400 }));
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    await user.click(screen.getByRole('button', { name: 'Open row actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Deactivate instead' }));
    expect(mocks.update).toHaveBeenCalledWith({ id: 'txr_1', data: { isActive: false } });
  });

  it('lists the active rates and shows inactive ones on request', async () => {
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    expect(screen.getByText('BTW Hoog 21%')).toBeTruthy();
    expect(screen.queryByText('BTW Oud 19%')).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    expect(screen.getByText('BTW Oud 19%')).toBeTruthy();
  });

  it('does not let the percentage of an existing rate be changed', async () => {
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    await user.click(screen.getByRole('button', { name: 'Open row actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByLabelText(/^percentage/i)).toHaveProperty('readOnly', true);
  });

  it('activates an inactive rate, and says so when that fails', async () => {
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    await user.click(screen.getByRole('checkbox'));
    await rowAction(user, 'Activate', 1);
    expect(mocks.update).toHaveBeenCalledWith({ id: 'txr_2', data: { isActive: true } });
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Tax rate activated'));

    mocks.update.mockRejectedValueOnce(new Error('offline'));
    await rowAction(user, 'Deactivate');
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('Could not save the tax rate', { description: 'offline' }),
    );
  });

  it('deletes a rate no booking uses, and does not offer to deactivate it on another failure', async () => {
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    await rowAction(user, 'Delete');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith('txr_1');
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Tax rate deleted'));

    mocks.remove.mockRejectedValueOnce(Object.assign(new Error('server'), { status: 500 }));
    await rowAction(user, 'Delete');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('Could not delete the tax rate', { description: 'server' }),
    );
    expect(screen.queryByRole('button', { name: 'Deactivate instead' })).toBeNull();
  });

  it('lets an admin add and delete a rate', async () => {
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    expect(screen.getByRole('button', { name: 'Add tax rate' })).toBeTruthy();
    await rowAction(user, 'Delete');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith('txr_1');
  });

  it('shows the rates without actions to someone who may not change settings', () => {
    mocks.can = ['settings:read'];
    render(<TaxRatesPage />);
    expect(screen.getByText('BTW Hoog 21%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add tax rate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open row actions' })).toBeNull();
  });

  it('offers a retry when the rates do not load', async () => {
    mocks.isError = true;
    const user = userEvent.setup();
    render(<TaxRatesPage />);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });
});
