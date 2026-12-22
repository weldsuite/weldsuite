import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ createTaxRate: vi.fn(), updateTaxRate: vi.fn(), deleteTaxRate: vi.fn() }));

vi.mock('@/lib/api/domains/weldbooks', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api/domains/weldbooks')>();
  return { ...original, accountingApi: { ...original.accountingApi, ...api } };
});

import { accountingKeys, useCreateTaxRate, useDeleteTaxRate, useUpdateTaxRate } from './use-accounting-queries';

const listKey = [...accountingKeys.taxRates.all, 'seeded'];
let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('tax rate mutations', () => {
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    client.setQueryData(listKey, { data: [] });
    for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue({ data: {} });
  });

  const stale = () => client.getQueryState(listKey)?.isInvalidated;

  it('creates a rate and refreshes the lists', async () => {
    const { result } = renderHook(() => useCreateTaxRate(), { wrapper });
    await act(() => result.current.mutateAsync({ name: 'New' }));
    expect(api.createTaxRate).toHaveBeenCalledWith({ name: 'New' });
    expect(stale()).toBe(true);
  });

  it('updates a rate and refreshes the lists', async () => {
    const { result } = renderHook(() => useUpdateTaxRate(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 'txr_1', data: { isActive: false } }));
    expect(api.updateTaxRate).toHaveBeenCalledWith('txr_1', { isActive: false });
    expect(stale()).toBe(true);
  });

  it('deletes a rate and refreshes the lists', async () => {
    const { result } = renderHook(() => useDeleteTaxRate(), { wrapper });
    await act(() => result.current.mutateAsync('txr_1'));
    expect(api.deleteTaxRate).toHaveBeenCalledWith('txr_1');
    expect(stale()).toBe(true);
  });
});
