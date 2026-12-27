import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const adjust = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashProduct: () => ({}),
  useWeldstashWarehouse: () => ({}),
  useAdjustWeldstashStock: () => ({ mutateAsync: adjust, isPending: false }),
  useWeldstashProducts: () => ({ data: { data: [{ id: 'p1', name: 'Widget', sku: 'W-1' }] } }),
  useWeldstashWarehouses: () => ({
    data: {
      data: [
        { id: 'w_odoo', name: 'Odoo warehouse', managedByConnectionId: 'conn_1' },
        { id: 'w_own', name: 'Own warehouse', managedByConnectionId: null },
      ],
    },
  }),
}));

import { AdjustStockDialog } from './adjust-stock-dialog';

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

describe('AdjustStockDialog', () => {
  it('does not offer a warehouse managed in Odoo, since its stock is kept there', async () => {
    const user = userEvent.setup();
    render(<AdjustStockDialog open onOpenChange={vi.fn()} />);
    const triggers = screen.getAllByRole('combobox');
    // Product first, warehouse second.
    await user.click(triggers[1]);
    expect(await screen.findByRole('option', { name: 'Own warehouse' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Odoo warehouse' })).not.toBeInTheDocument();
  });

  it('saves without a unit cost or lot number, which are optional', async () => {
    adjust.mockResolvedValue({});
    const user = userEvent.setup();
    render(<AdjustStockDialog open onOpenChange={vi.fn()} />);
    const [product, warehouse] = screen.getAllByRole('combobox');
    await user.click(product!);
    await user.click(await screen.findByRole('option', { name: /Widget/ }));
    await user.click(warehouse!);
    await user.click(await screen.findByRole('option', { name: 'Own warehouse' }));
    const quantity = screen.getByLabelText('Quantity change');
    await user.clear(quantity);
    await user.type(quantity, '4');
    await user.type(screen.getByLabelText('Reason'), 'Stock take');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(adjust).toHaveBeenCalledTimes(1));
    const sent = adjust.mock.calls[0]![0];
    expect(sent).toMatchObject({ productId: 'p1', warehouseId: 'w_own', delta: 4, reason: 'Stock take' });
    expect(sent.unitCost).toBeUndefined();
    expect(sent.lotNumber).toBeUndefined();
  });
});
