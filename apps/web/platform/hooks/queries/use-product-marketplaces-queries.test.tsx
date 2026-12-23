import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => api }) }));

import {
  productMarketplaceKeys,
  useProductMarketplaces,
  useProductMarketplaceStatus,
  usePublishToMarketplace,
  useRemoveFromMarketplace,
} from './use-product-marketplaces-queries';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const statusCalls = () => api.get.mock.calls.filter(([path]) => String(path).endsWith('/status')).length;

beforeEach(() => {
  for (const method of Object.values(api)) method.mockReset();
  api.get.mockResolvedValue({ data: {} });
  client.clear();
});

describe('selling a product on a marketplace', () => {
  it('asks for the for-sale status only of a product that is listed', async () => {
    const { rerender } = renderHook(({ listed }) => useProductMarketplaceStatus('prod_1', 'conn_1', listed), {
      wrapper,
      initialProps: { listed: false },
    });
    expect(api.get).not.toHaveBeenCalled();
    rerender({ listed: true });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/products/prod_1/marketplaces/conn_1/status'));
  });

  it('publishes with the price and reads the listing and its status again', async () => {
    api.put.mockResolvedValue({ data: {} });
    const { result } = renderHook(
      () => ({
        list: useProductMarketplaces('prod_1'),
        status: useProductMarketplaceStatus('prod_1', 'conn_1', true),
        publish: usePublishToMarketplace(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));

    await result.current.publish.mutateAsync({ productId: 'prod_1', connectionId: 'conn_1', price: '12.50' });
    expect(api.put).toHaveBeenCalledWith('/products/prod_1/marketplaces/conn_1', { price: '12.50' });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    expect(statusCalls()).toBe(2);
  });

  it('forgets the status of a removed offer and reads the list again', async () => {
    api.delete.mockResolvedValue(undefined);
    client.setQueryData(productMarketplaceKeys.status('prod_1', 'conn_1'), { data: { countries: [] } });
    const { result } = renderHook(
      () => ({ list: useProductMarketplaces('prod_1'), remove: useRemoveFromMarketplace() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));

    await result.current.remove.mutateAsync({ productId: 'prod_1', connectionId: 'conn_1' });
    expect(api.delete).toHaveBeenCalledWith('/products/prod_1/marketplaces/conn_1');
    expect(client.getQueryData(productMarketplaceKeys.status('prod_1', 'conn_1'))).toBeUndefined();
    expect(api.get.mock.calls.map(([path]) => path)).toEqual([
      '/products/prod_1/marketplaces',
      '/products/prod_1/marketplaces',
    ]);
  });
});
