import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.hoisted(() => vi.fn(async (_path: string) => ({ data: [{ id: 'a', stageId: 's1', enteredAt: null }] })));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ get }) }) }));
vi.mock('@weldsuite/realtime/react', () => ({ useTopic: vi.fn() }));

import { useDealStageEntries } from './use-opportunities-queries';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe('useDealStageEntries', () => {
  it('asks for the tracked stages', async () => {
    const { result } = renderHook(() => useDealStageEntries(['s1', 's2'], ['a:s1']), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'a', stageId: 's1', enteredAt: null }]));
    expect(get).toHaveBeenCalledWith('/opportunities/time-in-stage?stageIds=s1,s2');
  });

  it('asks nothing without a tracked stage or a deal in one', () => {
    get.mockClear();
    renderHook(() => useDealStageEntries([], []), { wrapper });
    renderHook(() => useDealStageEntries(['s1'], []), { wrapper });
    expect(get).not.toHaveBeenCalled();
  });
});
