/** Screens that need a whole list read every page of it, not only the first. */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn(), listEmployees: vi.fn(), listAbsences: vi.fn(), listAttendance: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ weldhr: { listEmployees: api.listEmployees, listAbsences: api.listAbsences, listAttendance: api.listAttendance } }),
  useAppApiClient: () => ({ getClient: async () => ({ get: api.get }) }),
}));

import { useAllArticles } from './use-helpdesk-queries';
import { useAllHrAbsences, useAllHrEmployees, useInfiniteHrAbsences, useInfiniteHrAttendance } from './use-weldhr-queries';
import { useAllWeldstashProductStock, useAllWeldstashWarehouses, useWeldstashSuppliersById } from './use-weldstash-queries';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const FIRST = { data: [{ id: 'a' }], pagination: { totalCount: 2, hasMore: true, cursor: 'next' } };
const LAST = { data: [{ id: 'b' }], pagination: { totalCount: 2, hasMore: false, cursor: null } };

beforeEach(() => {
  api.get.mockReset().mockImplementation(async (url: string) => (url.includes('cursor=next') ? LAST : FIRST));
  const list = async ({ cursor }: { cursor?: string }) => (cursor === 'next' ? LAST : FIRST);
  api.listEmployees.mockReset().mockImplementation(list);
  api.listAbsences.mockReset().mockImplementation(list);
  api.listAttendance.mockReset().mockImplementation(list);
});

describe('lists read to the end', () => {
  it.each([
    ['help center articles', () => useAllArticles({ status: 'published', originals: '1' }), '/articles?', 'status=published'],
    ['warehouses', () => useAllWeldstashWarehouses(), '/warehouses?', 'limit=100'],
    ['the stock of a product', () => useAllWeldstashProductStock('prod_1'), '/inventory?', 'productId=prod_1'],
  ])('%s', async (_name, useList, path, filter) => {
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.data?.data.map((row) => row.id)).toEqual(['a', 'b']));
    expect(api.get).toHaveBeenCalledTimes(2);
    for (const [url] of api.get.mock.calls) {
      expect(url).toContain(path);
      expect(url).toContain(filter);
    }
  });

  it('employees', async () => {
    const { result } = renderHook(() => useAllHrEmployees({ status: 'active' }), { wrapper });
    await waitFor(() => expect(result.current.data?.data).toHaveLength(2));
    expect(api.listEmployees).toHaveBeenLastCalledWith({ status: 'active', limit: 200, cursor: 'next' });
  });

  it('absences of a period', async () => {
    const period = { from: '2026-11-16', to: '2026-11-22' };
    const { result } = renderHook(() => useAllHrAbsences(period), { wrapper });
    await waitFor(() => expect(result.current.data?.data).toHaveLength(2));
    expect(api.listAbsences).toHaveBeenLastCalledWith({ ...period, limit: 200, cursor: 'next' });
  });
});

describe('lists that load more', () => {
  it.each([
    ['attendance', () => useInfiniteHrAttendance({ status: 'late', limit: 50 }), api.listAttendance, { status: 'late', limit: 50 }],
    ['absences', () => useInfiniteHrAbsences({ status: 'ongoing', limit: 50 }), api.listAbsences, { status: 'ongoing', limit: 50 }],
  ])('%s continues from the cursor with the same page size', async (_name, useList, list, params) => {
    const { result } = renderHook(() => useList(), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    expect(result.current.data?.pages.flatMap((page) => page.data.map((row) => row.id))).toEqual(['a', 'b']);
    expect(list).toHaveBeenLastCalledWith({ ...params, cursor: 'next' });
  });
});

describe('useWeldstashSuppliersById', () => {
  it('reads each supplier once, by id', async () => {
    api.get.mockImplementation(async (url: string) => ({ data: { id: url.split('/').at(-1), minimumOrderValue: '50.00' } }));
    const { result } = renderHook(() => useWeldstashSuppliersById(['s1', 's2', 's1']), { wrapper });
    await waitFor(() => expect(result.current.size).toBe(2));
    expect(result.current.get('s2')?.minimumOrderValue).toBe('50.00');
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/wms-suppliers/s1', '/wms-suppliers/s2']);
  });
});
