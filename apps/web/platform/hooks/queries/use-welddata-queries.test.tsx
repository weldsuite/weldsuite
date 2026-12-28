import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const { get, post, del } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock('@/lib/api/use-app-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAppApiClient: () => ({ getClient: async () => ({ get, post, delete: del }) }),
}));

import { useAddLeads, useConvertLead, useRemoveLead, useWelddataLeads } from './use-welddata-queries';

/** A list of `total` leads, served in the pages the request asks for; `down` fails every page but the first. */
function serve(total: number, down = false) {
  get.mockImplementation(async (path: string) => {
    const params = new URL(path, 'http://x').searchParams;
    if (down && params.has('cursor')) throw new Error('down');
    const from = Number(params.get('cursor') ?? 0);
    const to = Math.min(from + Number(params.get('limit')), total);
    return {
      data: Array.from({ length: to - from }, (_, i) => ({ id: `l${from + i}` })),
      pagination: { totalCount: total, hasMore: to < total, cursor: to < total ? String(to) : null },
    };
  });
}

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  get.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('useWelddataLeads', () => {
  it('loads every lead of a list, not only the first page (TASK-892)', async () => {
    serve(230);
    const { result } = renderHook(() => useWelddataLeads('l1'), { wrapper });
    await waitFor(() => expect(result.current.leads).toHaveLength(230));
    expect(result.current.totalCount).toBe(230);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('stops by itself at 1,000 leads and knows how many there are', async () => {
    serve(2500);
    const { result } = renderHook(() => useWelddataLeads('l1'), { wrapper });
    await waitFor(() => expect(result.current.leads).toHaveLength(1000));
    expect(result.current.totalCount).toBe(2500);
    expect(result.current.hasNextPage).toBe(true);
    expect(get).toHaveBeenCalledTimes(10);
  });

  it('does not keep asking after a page failed', async () => {
    serve(230, true);
    const { result } = renderHook(() => useWelddataLeads('l1'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.leads).toHaveLength(100);
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('changes to the leads of a list', () => {
  it('loads the list again after leads are added, removed or converted', async () => {
    serve(2);
    post.mockResolvedValue({ data: {} });
    del.mockResolvedValue(undefined);
    const { result } = renderHook(
      () => ({ list: useWelddataLeads('l1'), add: useAddLeads(), remove: useRemoveLead(), convert: useConvertLead() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.leads).toHaveLength(2));

    serve(3);
    await result.current.add.mutateAsync({ listId: 'l1', input: {} as never });
    await waitFor(() => expect(result.current.list.leads).toHaveLength(3));
    serve(2);
    await result.current.remove.mutateAsync({ listId: 'l1', id: 'l2' });
    await waitFor(() => expect(result.current.list.leads).toHaveLength(2));
    const loads = get.mock.calls.length;
    await result.current.convert.mutateAsync({ listId: 'l1', id: 'l0' });
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(loads));
  });
});
