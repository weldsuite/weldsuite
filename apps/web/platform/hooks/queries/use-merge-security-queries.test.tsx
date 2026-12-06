import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({
  weldmerge: {
    repositories: { startScan: vi.fn(), update: vi.fn(), dependencies: vi.fn(), sbom: vi.fn(), vex: vi.fn() },
    security: {
      overview: vi.fn(),
      findings: {
        list: vi.fn(),
        get: vi.fn(),
        update: vi.fn(),
        bulk: vi.fn(),
        createIssue: vi.fn(),
        createIssues: vi.fn(),
        explain: vi.fn(),
      },
      scans: { list: vi.fn() },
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
  useCreateMergeFindingIssue,
  useCreateMergeFindingIssues,
  useExplainMergeFinding,
  useExportMergeSecurity,
  useMergeDependencies,
  useMergeFinding,
  useMergeFindings,
  useMergePullRequestSecurity,
  useMergeScans,
  useMergeSecurityOverview,
  useMergeSecuritySettings,
  useStartMergeScan,
  useToggleMergeSecurityScan,
  useUpdateMergeFinding,
  useUpdateMergeSecuritySettings,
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

describe('reads', () => {
  it('the overview asks for one repository or all of them', async () => {
    api.weldmerge.security.overview.mockResolvedValue({ data: { openTotal: 3 } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useMergeSecurityOverview('mrp_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ openTotal: 3 }));
    expect(api.weldmerge.security.overview).toHaveBeenCalledWith({ repositoryId: 'mrp_1' });
    expect(mergeSecurityKeys.overview(undefined)).toEqual(['weldmerge', 'security', 'overview', 'all']);
  });

  it('a finding loads by id and waits while there is none', async () => {
    api.weldmerge.security.findings.get.mockResolvedValue({ data: { id: 'mfd_1' } });
    const { wrapper } = setup();
    const empty = renderHook(() => useMergeFinding(''), { wrapper });
    expect(empty.result.current.fetchStatus).toBe('idle');
    const { result } = renderHook(() => useMergeFinding('mfd_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ id: 'mfd_1' }));
    expect(api.weldmerge.security.findings.get).toHaveBeenCalledTimes(1);
  });

  it('scans and settings answer their data', async () => {
    api.weldmerge.security.scans.list.mockResolvedValue({ data: [{ id: 'msc_1' }] });
    api.weldmerge.security.settings.get.mockResolvedValue({ data: { storeSnippets: true } });
    const { wrapper } = setup();
    const scans = renderHook(() => useMergeScans({ repositoryId: 'mrp_1' }), { wrapper });
    const settings = renderHook(() => useMergeSecuritySettings(), { wrapper });
    await waitFor(() => expect(scans.result.current.data).toEqual([{ id: 'msc_1' }]));
    await waitFor(() => expect(settings.result.current.data).toEqual({ storeSnippets: true }));
    expect(api.weldmerge.security.scans.list).toHaveBeenCalledWith({ repositoryId: 'mrp_1' });
  });

  it('dependencies page with the cursor and wait for a repository', async () => {
    api.weldmerge.repositories.dependencies
      .mockResolvedValueOnce({ data: [{ id: 'd1' }], pagination: { totalCount: 2, hasMore: true, cursor: 'c1' } })
      .mockResolvedValueOnce({ data: [{ id: 'd2' }], pagination: { totalCount: 2, hasMore: false, cursor: null } });
    const { wrapper } = setup();
    const none = renderHook(() => useMergeDependencies('', {}), { wrapper });
    expect(none.result.current.fetchStatus).toBe('idle');
    const { result } = renderHook(() => useMergeDependencies('mrp_1', { ecosystem: 'npm' }), { wrapper });
    await waitFor(() => expect(result.current.data?.totalCount).toBe(2));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.weldmerge.repositories.dependencies).toHaveBeenLastCalledWith('mrp_1', { ecosystem: 'npm', cursor: 'c1' });
    await waitFor(() => expect(result.current.data?.dependencies).toHaveLength(2));
  });
});

describe('finding changes', () => {
  it('triage updates the finding and refetches security', async () => {
    api.weldmerge.security.findings.update.mockResolvedValue({ data: { id: 'mfd_1', status: 'dismissed' } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useUpdateMergeFinding(), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ id: 'mfd_1', input: { status: 'dismissed', resolution: 'false_positive' } as never });
    });
    expect(answer).toEqual({ id: 'mfd_1', status: 'dismissed' });
    expect(invalidatedKeys(spy)).toEqual([mergeSecurityKeys.all]);
  });

  it('an issue from one finding or many refetches security and the issue lists', async () => {
    api.weldmerge.security.findings.createIssue.mockResolvedValue({ data: { issueId: 'mis_1' } });
    api.weldmerge.security.findings.createIssues.mockResolvedValue({ data: { created: 2 } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const one = renderHook(() => useCreateMergeFindingIssue(), { wrapper });
    const many = renderHook(() => useCreateMergeFindingIssues(), { wrapper });
    await act(async () => {
      await one.result.current.mutateAsync({ id: 'mfd_1' });
      await many.result.current.mutateAsync({ ids: ['mfd_1', 'mfd_2'] } as never);
    });
    expect(api.weldmerge.security.findings.createIssue).toHaveBeenCalledWith('mfd_1', undefined);
    expect(invalidatedKeys(spy)).toEqual([
      mergeSecurityKeys.all,
      ['weldmerge', 'issues'],
      mergeSecurityKeys.all,
      ['weldmerge', 'issues'],
    ]);
  });

  it('an explanation is asked for and nothing is refetched', async () => {
    api.weldmerge.security.findings.explain.mockResolvedValue({ data: { text: 'Upgrade lodash.' } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useExplainMergeFinding(), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ id: 'mfd_1', input: { mode: 'explain' } as never });
    });
    expect(answer).toEqual({ text: 'Upgrade lodash.' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('saved settings land in the cache before the refetch', async () => {
    api.weldmerge.security.settings.update.mockResolvedValue({ data: { storeSnippets: false } });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useUpdateMergeSecuritySettings(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ storeSnippets: false });
    });
    expect(client.getQueryData(mergeSecurityKeys.settings())).toEqual({ data: { storeSnippets: false } });
  });
});

describe('exports', () => {
  const response = (disposition: string | null) =>
    ({
      headers: new Headers(disposition ? { 'content-disposition': disposition } : {}),
      blob: async () => new Blob(['{}']),
    }) as unknown as Response;

  function download() {
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    return { names, click };
  }

  it('saves the VEX document under the name the server gave', async () => {
    api.weldmerge.repositories.vex.mockResolvedValue(response("attachment; filename*=UTF-8''acme%20api-vex.json"));
    const { names, click } = download();
    const { wrapper } = setup();
    const { result } = renderHook(() => useExportMergeSecurity(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ repositoryId: 'mrp_1', repositoryName: 'acme/api', export: { kind: 'vex' } });
    });
    expect(api.weldmerge.repositories.vex).toHaveBeenCalledWith('mrp_1');
    expect(names).toEqual(['acme api-vex.json']);
    click.mockRestore();
  });

  it('falls back to a name from the repository for each SBOM format', async () => {
    api.weldmerge.repositories.sbom
      .mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response('attachment; filename="%E0%A4%A.json"'));
    const { names, click } = download();
    const { wrapper } = setup();
    const { result } = renderHook(() => useExportMergeSecurity(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ repositoryId: 'mrp_1', repositoryName: 'acme/api', export: { kind: 'sbom', format: 'spdx' } });
      await result.current.mutateAsync({ repositoryId: 'mrp_1', repositoryName: 'acme/api', export: { kind: 'sbom', format: 'cyclonedx' } });
      await result.current.mutateAsync({ repositoryId: 'mrp_1', repositoryName: 'acme/api', export: { kind: 'sbom', format: 'cyclonedx' } });
    });
    expect(api.weldmerge.repositories.sbom).toHaveBeenCalledWith('mrp_1', 'spdx');
    // A name that doesn't decode is kept as sent.
    expect(names).toEqual(['acme-api-sbom.spdx.json', 'acme-api-sbom.cdx.json', '%E0%A4%A.json']);
    click.mockRestore();
  });
});
