import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ hasNextPage: true, fetchNextPage: vi.fn() }));

vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashWarehouse: () => ({ data: { data: { id: 'wh_1', name: 'Main' } }, isLoading: false, error: null }),
  useInfiniteWeldstashStock: () => ({
    data: {
      pages: [
        { data: [{ id: 's1', productName: 'Lamp', quantityAvailable: 1, quantityOnHand: 2 }] },
        { data: [{ id: 's51', productName: 'Chair', quantityAvailable: 3, quantityOnHand: 4 }] },
      ],
    },
    hasNextPage: env.hasNextPage,
    isFetchingNextPage: false,
    fetchNextPage: env.fetchNextPage,
  }),
}));
vi.mock('@/components/objects/_shared/simple-object-panel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/objects/_shared/simple-object-panel')>()),
  SimpleObjectPanel: ({ renderTab }: { renderTab?: (tabId: string) => ReactNode }) => <div>{renderTab?.('stock')}</div>,
}));

import { WarehousePanel } from './warehouse-panel';

const props = { id: 'wh_1' } as React.ComponentProps<typeof WarehousePanel>;

beforeEach(() => {
  env.hasNextPage = true;
  env.fetchNextPage.mockReset();
});

it('shows the stock of every loaded page and loads the next', async () => {
  const user = userEvent.setup();
  render(<WarehousePanel {...props} />);
  expect(screen.getByText('Lamp')).toBeInTheDocument();
  expect(screen.getByText('Chair')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Load more' }));
  expect(env.fetchNextPage).toHaveBeenCalledOnce();
});

it('has no button once everything is there', () => {
  env.hasNextPage = false;
  render(<WarehousePanel {...props} />);
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
});
