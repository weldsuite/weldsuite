import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WeldstashStockRow } from '@weldsuite/core-api-client/schemas/weldstash';

interface StubColumn {
  id: string;
  render: (row: WeldstashStockRow) => ReactNode;
}

const env = vi.hoisted(() => ({
  warehouses: [] as { id: string; name: string; managedByConnectionId: string | null }[],
}));

vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelUrlSync: () => undefined,
}));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useAllWeldstashWarehouses: () => ({ data: { data: env.warehouses } }),
}));
vi.mock('./adjust-stock-dialog', () => ({
  AdjustStockDialog: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => (
    <div role="dialog">
      <input aria-label="quantity" />
      <button onClick={() => onOpenChange(false)}>cancel</button>
    </div>
  ),
}));
// The list shell is not under test: render its buttons and the warehouse cell of each row it is given.
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: ({
    items,
    columns,
    leftActionButtons,
    createButton,
  }: {
    items: WeldstashStockRow[];
    columns: StubColumn[];
    leftActionButtons?: ReactNode;
    createButton: { onClick: () => void };
  }) => {
    const warehouse = columns.find((c) => c.id === 'warehouse');
    return (
      <>
      {leftActionButtons}
      <button onClick={createButton.onClick}>adjust</button>
      <ul>
        {items.map((row) => (
          <li key={row.id} data-testid={`row-${row.id}`}>
            {warehouse?.render(row)}
          </li>
        ))}
      </ul>
      </>
    );
  },
}));

import { StockList } from './stock-list';

function row(id: string, warehouseId: string, warehouseName: string): WeldstashStockRow {
  return { id, productId: 'p1', warehouseId, warehouseName } as WeldstashStockRow;
}

const props = { isLoading: false, search: '', onSearchChange: vi.fn() };

beforeEach(() => {
  env.warehouses = [
    { id: 'w_odoo', name: 'Odoo warehouse', managedByConnectionId: 'conn_1' },
    { id: 'w_own', name: 'Own warehouse', managedByConnectionId: null },
  ];
});

describe('StockList', () => {
  it('marks only the rows in a warehouse managed in Odoo', () => {
    render(<StockList {...props} stock={[row('a', 'w_odoo', 'Odoo warehouse'), row('b', 'w_own', 'Own warehouse')]} />);
    expect(screen.getByTestId('row-a')).toHaveTextContent('Managed in Odoo');
    expect(screen.getByTestId('row-b')).not.toHaveTextContent('Managed in Odoo');
  });

  it('marks nothing while the warehouses have not loaded', () => {
    env.warehouses = [];
    render(<StockList {...props} stock={[row('a', 'w_odoo', 'Odoo warehouse')]} />);
    expect(screen.getByTestId('row-a')).not.toHaveTextContent('Managed in Odoo');
  });

  it('opens Adjust stock empty after a cancelled entry', async () => {
    const user = userEvent.setup();
    render(<StockList {...props} stock={[]} />);
    await user.click(screen.getByRole('button', { name: 'adjust' }));
    await user.type(screen.getByLabelText('quantity'), '77');
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    await user.click(screen.getByRole('button', { name: 'adjust' }));
    expect(screen.getByLabelText('quantity')).toHaveValue('');
  });

  it('says when only low stock is listed, and lifts the filter', async () => {
    const onClearLowStock = vi.fn();
    const { rerender } = render(<StockList {...props} stock={[]} onClearLowStock={onClearLowStock} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /Low stock only/ }));
    expect(onClearLowStock).toHaveBeenCalledTimes(1);
    rerender(<StockList {...props} stock={[]} />);
    expect(screen.queryByRole('button', { name: /Low stock only/ })).toBeNull();
  });
});
