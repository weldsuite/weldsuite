import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ data: undefined as unknown, error: null as Error | null, refetch: vi.fn() }));

vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelUrlSync: () => undefined,
}));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./components/product-dialog', () => ({ ProductDialog: () => null }));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useInfiniteWeldstashProducts: () => ({ ...env, isLoading: false, fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false }),
  useDeleteWeldstashProduct: () => ({ mutateAsync: vi.fn() }),
}));

import WeldStashProductsPage from './page';

beforeEach(() => {
  env.data = undefined;
  env.error = new Error('Server error');
  env.refetch.mockReset();
});

describe('WeldStash products that fail to load', () => {
  it('says so and tries again, instead of showing an empty catalogue', async () => {
    render(<WeldStashProductsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('Server error');
    expect(screen.queryByTestId('empty')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'retry' }));
    expect(env.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the rows it has when a later request fails', () => {
    env.data = { pages: [{ data: [{ id: 'p1', name: 'Mug', status: 'active' }] }] };
    render(<WeldStashProductsPage />);
    expect(screen.getByTestId('row-p1')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
