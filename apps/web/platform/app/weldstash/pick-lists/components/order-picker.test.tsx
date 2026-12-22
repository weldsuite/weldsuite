import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const get = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/use-app-api', () => {
  const getClient = async () => ({ get });
  return { useAppApiClient: () => ({ getClient }) };
});

import { OrderPicker } from './order-picker';

const order = (id: string, extra: Record<string, unknown>) => ({
  id,
  orderNumber: id.toUpperCase(),
  status: 'confirmed',
  approvalStatus: 'not_required',
  customerName: 'Acme',
  createdAt: '2026-12-01T00:00:00Z',
  ...extra,
});

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => ({
    data: url.includes('partial')
      ? [order('wc-2', { fulfillmentStatus: 'partial' })]
      : [order('wc-1', { fulfillmentStatus: 'unfulfilled' }), order('wc-3', { fulfillmentStatus: 'unfulfilled', status: 'cancelled' })],
  }));
});

describe('OrderPicker', () => {
  it('lists the orders with something left to pick and hands back the id', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<OrderPicker value="" onChange={onChange} />);
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByText('WC-2'));
    expect(onChange).toHaveBeenCalledWith('wc-2');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/orders?fulfillmentStatus=unfulfilled&limit=20'));
    expect(screen.queryByText('WC-3')).not.toBeInTheDocument();
  });
});
