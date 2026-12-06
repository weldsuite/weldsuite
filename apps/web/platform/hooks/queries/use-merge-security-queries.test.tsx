import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({
  weldmerge: {
    repositories: { startScan: vi.fn(), update: vi.fn() },
    security: {
      overview: vi.fn(),
      findings: { list: vi.fn(), update: vi.fn(), bulk: vi.fn() },
      settings: { get: vi.fn(), update: vi.fn() },
      pullRequest: vi.fn(),
    },
  },
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => api,
  useAppApiClient: () => ({ getClient: async () => ({}) }),
}));

import {
  mergeSecurityKeys,
  useBulkMergeFindings,
  useMergeFindings,
  useMergePullRequestSecurity,
  useStartMergeScan,
  useToggleMergeSecurityScan,
} from './use-merge-security-queries';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

const invalidatedKeys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((call) => (call[0] as { queryKey: readonly unknown[] }).queryKey);

beforeEach(() => vi.clearAllMocks());

describe('merge security query keys', () => {
  it('sit under the weldmerge realtime root', () => {
    const keys = [
      mergeSecurityKeys.all,
      mergeSecurityKeys.overview(undefined),
      mergeSecurityKeys.settings(),
      mergeSecurityKeys.pullRequest('mpr_1'),
    ];
    for (const key of keys) expect(key.slice(0, 2)).toEqual(['weldmerge', 'security']);
  });
});

describe('findings', () => {
  it('pages with the cursor the server returned', async () => {
    api.weldmerge.security.findings.list
      .mockResolvedValueOnce({ data: [{ id: 'f1' }], pagination: { totalCount: 2, hasMore: true, cursor: 'c1' } })
      .mockResolvedValueOnce({ data: [{ id: 'f2' }], pagination: { totalCount: 2, hasMore: false, cursor: null } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useMergeFindings({ status: ['open'] }), { wrapper });
    await waitFor(() => expect(result.current.data?.findings).toHaveLength(1));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.weldmerge.security.findings.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c1', status: ['open'] }));
    await waitFor(() => expect(result.current.data?.findings).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('a bulk change refetches everything security shows', async () => {
    api.weldmerge.security.findings.bulk.mockResolvedValue({ data: { updated: 2 } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useBulkMergeFindings(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ ids: ['f1', 'f2'], action: 'reopen' } as never);
    });
    expect(invalidatedKeys(spy)).toContainEqual(mergeSecurityKeys.all);
  });
});

describe('scanning a repository', () => {
  it('turning it on sends securityScan and refetches repositories and security', async () => {
    api.weldmerge.repositories.update.mockResolvedValue({ data: { id: 'mrp_1' } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useToggleMergeSecurityScan(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 'mrp_1', securityScan: true });
    });
    expect(api.weldmerge.repositories.update).toHaveBeenCalledWith('mrp_1', { securityScan: true });
    expect(invalidatedKeys(spy)).toContainEqual(mergeSecurityKeys.all);
  });

  it('scan now starts a scan', async () => {
    api.weldmerge.repositories.startScan.mockResolvedValue({ data: { scanId: 'msc_1' } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useStartMergeScan(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync('mrp_1');
    });
    expect(api.weldmerge.repositories.startScan).toHaveBeenCalledWith('mrp_1');
  });
});

describe('a pull request scan', () => {
  it('keeps polling while the scan runs and stops once it finished', async () => {
    api.weldmerge.security.pullRequest.mockResolvedValue({ data: { scan: { status: 'running' }, introduced: [], conclusion: null } });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useMergePullRequestSecurity('mpr_1'), { wrapper });
    await waitFor(() => expect(result.current.data?.scan?.status).toBe('running'));
    const query = client.getQueryCache().find({ queryKey: mergeSecurityKeys.pullRequest('mpr_1') });
    const interval = (query?.options as { refetchInterval?: (q: unknown) => number | false }).refetchInterval;
    expect(typeof interval?.(query)).toBe('number');
    api.weldmerge.security.pullRequest.mockResolvedValue({ data: { scan: { status: 'succeeded' }, introduced: [], conclusion: 'success' } });
    await act(async () => {
      await client.refetchQueries({ queryKey: mergeSecurityKeys.pullRequest('mpr_1') });
    });
    expect(interval?.(query)).toBe(false);
  });
});
