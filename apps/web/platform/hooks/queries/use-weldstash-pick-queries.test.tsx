import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const client = vi.hoisted(() => ({
  patch: vi.fn(async () => ({ data: { id: 'pl_1', status: 'in_progress' } })),
  post: vi.fn(async () => ({ data: { id: 'pli_1', status: 'picked', quantityPicked: 2, quantityShort: 0 } })),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));

import {
  useCompleteWeldstashPickList,
  useConfirmWeldstashPickItem,
  useStartWeldstashPickList,
} from './use-weldstash-queries';

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('picking hooks', () => {
  it('start patches /pick-lists/:id/start', async () => {
    const { result } = renderHook(() => useStartWeldstashPickList(), { wrapper });
    result.current.mutate('pl_1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.patch).toHaveBeenCalledWith('/pick-lists/pl_1/start', {});
  });

  it('pick line posts the scan to /pick-lists/:id/items/:itemId/pick', async () => {
    const { result } = renderHook(() => useConfirmWeldstashPickItem(), { wrapper });
    const input = { quantity: 2, productBarcode: 'SKU-1', locationBarcode: 'A-01' };
    result.current.mutate({ id: 'pl_1', itemId: 'pli_1', input });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.post).toHaveBeenCalledWith('/pick-lists/pl_1/items/pli_1/pick', input);
  });

  it('complete patches /pick-lists/:id/complete', async () => {
    const { result } = renderHook(() => useCompleteWeldstashPickList(), { wrapper });
    result.current.mutate('pl_1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.patch).toHaveBeenCalledWith('/pick-lists/pl_1/complete', {});
  });
});
