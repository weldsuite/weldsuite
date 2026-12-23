import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFeedPreview, useWorkflowFeeds } from './use-automation-queries';

const get = vi.fn();
const post = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get, post }) }),
}));

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe('the feed trigger queries', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
  });

  it('reads how the last checks of a saved workflow went', async () => {
    const state = { triggerId: 't1', url: 'https://a.example.com/feed', lastCheckedAt: null, lastSuccessAt: null, lastError: null };
    get.mockResolvedValue({ data: [state] });
    const { result } = renderHook(() => useWorkflowFeeds('wf_1'), { wrapper });
    await waitFor(() => expect(result.current.data?.data).toEqual([state]));
    expect(get).toHaveBeenCalledWith('/workflow-triggers/feeds?workflowId=wf_1');
  });

  it('asks nothing for a workflow that is not saved yet', () => {
    renderHook(() => useWorkflowFeeds(''), { wrapper });
    expect(get).not.toHaveBeenCalled();
  });

  it('reads a feed only when asked to, and does not retry a failure', async () => {
    post.mockRejectedValue(new Error('offline'));
    const { result, rerender } = renderHook(({ enabled }) => useFeedPreview('https://a.example.com/feed', enabled), {
      wrapper,
      initialProps: { enabled: false },
    });
    expect(post).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/workflow-triggers/feeds/preview', { url: 'https://a.example.com/feed' });
  });
});
