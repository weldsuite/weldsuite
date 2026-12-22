import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn() }));
const rates = [
  { id: 'txr_1', name: 'BTW Hoog 21%', rate: '21.0000', type: 'both', isActive: true, isDefault: true },
  { id: 'txr_2', name: 'BTW Oud 19%', rate: '19.0000', type: 'sales', isActive: false, isDefault: false },
];

vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/lib/weldbooks/use-jurisdiction', () => ({
  useCurrentJurisdiction: () => ({ entity: { id: 'ent_1' }, code: 'NL' }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingTaxRates: () => ({ data: { data: rates }, isLoading: false, isError: false }),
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
  beforeEach(() => vi.clearAllMocks());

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
});
