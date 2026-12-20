import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { MergeCheckStatus } from '@weldsuite/app-api-client/schemas/weldmerge-review';

const api = vi.hoisted(() => ({
  weldmerge: { pullRequests: { checks: vi.fn() } },
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));

import { useMergePullRequestChecks, weldmergeReviewKeys } from './use-weldmerge-review-queries';
import { weldmergeKeys } from './use-weldmerge-queries';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

function answer(status: MergeCheckStatus) {
  return {
    data: {
      headSha: 'abc1234',
      status,
      checks: [
        {
          id: 'run:1',
          name: 'test',
          status,
          source: null,
          description: null,
          url: null,
          startedAt: null,
          completedAt: null,
        },
      ],
    },
  };
}

describe('useMergePullRequestChecks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());

  it('sits under the pull request, so its realtime refresh reaches it', () => {
    expect(weldmergeReviewKeys.checks('mpr_1').slice(0, -1)).toEqual([...weldmergeKeys.pullRequest('mpr_1')]);
  });

  it('reads the checks again every 30 seconds while one is still running', async () => {
    api.weldmerge.pullRequests.checks.mockResolvedValue(answer('pending'));
    const { wrapper } = setup();
    const { result } = renderHook(() => useMergePullRequestChecks('mpr_1'), { wrapper });
    await waitFor(() => expect(result.current.data?.status).toBe('pending'));
    expect(api.weldmerge.pullRequests.checks).toHaveBeenCalledWith('mpr_1');

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(api.weldmerge.pullRequests.checks).toHaveBeenCalledTimes(2));
  });

  it('stops reading them once every check has finished', async () => {
    api.weldmerge.pullRequests.checks.mockResolvedValue(answer('success'));
    const { wrapper } = setup();
    const { result } = renderHook(() => useMergePullRequestChecks('mpr_1'), { wrapper });
    await waitFor(() => expect(result.current.data?.status).toBe('success'));

    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(api.weldmerge.pullRequests.checks).toHaveBeenCalledTimes(1);
  });

  it('reads nothing while turned off or without a pull request', async () => {
    const { wrapper } = setup();
    renderHook(() => useMergePullRequestChecks('mpr_1', false), { wrapper });
    renderHook(() => useMergePullRequestChecks(''), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(api.weldmerge.pullRequests.checks).not.toHaveBeenCalled();
  });
});
