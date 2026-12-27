import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  canAdd: true,
  toast: { success: vi.fn(), error: vi.fn() },
  salesApi: { getMissingOrderVat: vi.fn(), addMissingOrderVat: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canAdd }));
vi.mock('@/lib/router', async () => {
  const { HrefLink } = await import('../../invoices/components/test-utils');
  return { Link: HrefLink };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatMoney: (value: number) => `€${value.toFixed(2)}`, formatDate: (value: string) => value }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));

import { MissingOrderVat } from './missing-order-vat';
import { renderWithProviders } from '../../invoices/components/test-utils';

const row = (id: string, taxAmount: number, reason: string | null = null) => ({
  id, number: id.toUpperCase(), type: taxAmount < 0 ? 'credit_note' : 'invoice', date: '2026-12-01', taxableAmount: 0, taxAmount, reverseCharge: false, reason,
});
const found = (...documents: ReturnType<typeof row>[]) => ({ data: { documents } });

describe('MissingOrderVat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.canAdd = true;
    env.salesApi.getMissingOrderVat.mockResolvedValue(found(row('inv-1', 21), row('cn-1', -1), row('inv-2', 42, 'filed')));
    env.salesApi.addMissingOrderVat.mockResolvedValue({ data: { added: 2, documents: [] } });
  });

  it('adds the VAT of the open periods after a confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MissingOrderVat />);
    const banner = await screen.findByTestId('missing-order-vat');
    expect(banner).toHaveTextContent('not in the VAT return yet: 2, with €20.00 of VAT in total.');
    expect(within(banner).queryByText('INV-2')).toBeNull();
    await user.click(within(banner).getByRole('button', { name: 'Add to the VAT return' }));
    expect(env.salesApi.addMissingOrderVat).not.toHaveBeenCalled();
    env.salesApi.getMissingOrderVat.mockResolvedValue(found());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add to the VAT return' }));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Added to the VAT return. Documents: 2', expect.anything()));
    await waitFor(() => expect(screen.queryByTestId('missing-order-vat')).toBeNull());
  });

  it('names the sales to EU businesses with their amount', async () => {
    env.salesApi.getMissingOrderVat.mockResolvedValue(
      found(row('inv-1', 21), { ...row('inv-3', 0), taxableAmount: 100, reverseCharge: true }, { ...row('cn-3', 0), taxableAmount: -10, reverseCharge: true }),
    );
    renderWithProviders(<MissingOrderVat />);
    const banner = await screen.findByTestId('missing-order-vat');
    expect(banner).toHaveTextContent('with €21.00 of VAT in total');
    expect(banner).toHaveTextContent('other EU countries among them: 2, €90.00 in total.');
    expect(banner).toHaveTextContent('EU business, no VAT: €100.00');
  });

  it('only lists the documents of filed periods, with the reason', async () => {
    env.salesApi.getMissingOrderVat.mockResolvedValue(found(row('inv-2', 42, 'filed')));
    renderWithProviders(<MissingOrderVat />);
    const list = await screen.findByTestId('blocked-order-vat');
    expect(within(list).getByText('INV-2')).toHaveAttribute('href', '/weldbooks/invoices/inv-2');
    expect(list).toHaveTextContent('Period already filed or locked');
    expect(screen.queryByRole('button', { name: 'Add to the VAT return' })).toBeNull();
  });

  it('keeps the dialog open when adding fails', async () => {
    env.salesApi.addMissingOrderVat.mockRejectedValue(new Error('A VAT return was filed in the meantime.'));
    const user = userEvent.setup();
    renderWithProviders(<MissingOrderVat />);
    await user.click(await screen.findByRole('button', { name: 'Add to the VAT return' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add to the VAT return' }));
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('Could not add the documents', { description: 'A VAT return was filed in the meantime.' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('can only be read without the permission', async () => {
    env.canAdd = false;
    renderWithProviders(<MissingOrderVat />);
    expect(await screen.findByTestId('missing-order-vat')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to the VAT return' })).toBeNull();
  });
});
