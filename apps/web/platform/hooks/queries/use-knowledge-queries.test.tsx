import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => api }),
}));

import {
  knowledgeKeys,
  useDeleteKnowledgePage,
  useKnowledgeTrash,
  useRestoreKnowledgePage,
} from './use-knowledge-queries';

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function invalidated() {
  const spy = vi.spyOn(client, 'invalidateQueries');
  return () => spy.mock.calls.map(([filters]) => filters?.queryKey);
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.clearAllMocks();
});

describe('WeldKnow trash queries', () => {
  it('lists the deleted pages', async () => {
    const trashed = { id: 'kpag_1', title: 'Handbook' };
    api.get.mockResolvedValue({ data: [trashed] });

    const { result } = renderHook(() => useKnowledgeTrash(), { wrapper });

    await waitFor(() => expect(result.current.data?.data).toEqual([trashed]));
    expect(api.get).toHaveBeenCalledWith('/knowledge/trash');
  });

  it('refreshes the trash after a page is deleted', async () => {
    api.delete.mockResolvedValue(undefined);
    const keys = invalidated();
    const { result } = renderHook(() => useDeleteKnowledgePage(), { wrapper });

    await act(() => result.current.mutateAsync('kpag_1'));

    expect(api.delete).toHaveBeenCalledWith('/knowledge/pages/kpag_1');
    expect(keys()).toContainEqual(knowledgeKeys.trash());
  });

  it('refreshes every tree, the trash and the page itself after a restore', async () => {
    api.post.mockResolvedValue({ data: { id: 'kpag_1' } });
    client.setQueryData(knowledgeKeys.tree('kspc_1'), { data: [] });
    const keys = invalidated();
    const { result } = renderHook(() => useRestoreKnowledgePage(), { wrapper });

    await act(() => result.current.mutateAsync('kpag_1'));

    expect(api.post).toHaveBeenCalledWith('/knowledge/pages/kpag_1/restore', {});
    expect(keys()).toEqual(
      expect.arrayContaining([knowledgeKeys.trash(), knowledgeKeys.favorites(), knowledgeKeys.pageDetail('kpag_1')]),
    );
    expect(client.getQueryState(knowledgeKeys.tree('kspc_1'))?.isInvalidated).toBe(true);
  });
});
