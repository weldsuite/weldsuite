import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const getMock = vi.fn();
const postMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({}),
  useAppApiClient: () => ({ getClient: async () => ({ get: getMock, post: postMock, patch: async () => ({ data: { id: 'wm_1' } }) }) }),
}));

import { parseRuntimeConfig, setRuntimeConfig } from '@/lib/runtime-config';
import { useInstallApp, useUpdateMemberRole, useWorkspaceMemberDirectory } from './use-settings-queries';
import { invalidateMemberDirectories } from './use-team-queries';

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('useWorkspaceMemberDirectory', () => {
  it('follows every cursor page of the member directory', async () => {
    getMock
      .mockResolvedValueOnce({
        data: [{ userId: 'user_ada', picture: 'https://cdn.test/ada.png' }],
        pagination: { totalCount: 2, hasMore: true, cursor: 'c1' },
      })
      .mockResolvedValueOnce({
        data: [{ userId: 'user_grace', picture: null }],
        pagination: { totalCount: 2, hasMore: false, cursor: null },
      });
    const { result } = renderHook(() => useWorkspaceMemberDirectory(), { wrapper });

    await waitFor(() => expect(result.current.data?.data).toHaveLength(2));
    expect(getMock).toHaveBeenNthCalledWith(1, '/team-members?limit=100&memberType=all');
    expect(getMock).toHaveBeenNthCalledWith(2, '/team-members?limit=100&memberType=all&cursor=c1');
  });

  it('gives members without a picture the letter avatar of their account, and someone invited one too', async () => {
    setRuntimeConfig(parseRuntimeConfig({ auth: { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web', identityProvider: 'weldid' } }));
    getMock.mockResolvedValue({
      data: [
        { userId: 'usr_ada', name: 'Ada', picture: 'https://cdn.test/ada.png', status: 'ACTIVE' },
        { userId: 'usr_grace', name: 'Grace', picture: null, status: 'ACTIVE' },
        { userId: 'pending_clerk_1', name: 'Invited', picture: null, status: 'PENDING' },
      ],
      pagination: { totalCount: 3, hasMore: false, cursor: null },
    });
    const { result } = renderHook(() => useWorkspaceMemberDirectory(), { wrapper });
    await waitFor(() => expect(result.current.data?.data).toHaveLength(3));
    expect(result.current.data?.data.map((member) => member.letterAvatar)).toEqual([
      undefined,
      expect.stringMatching(/^https:\/\/id\.example\.eu\/avatars\/v1\/\d+-47\.svg$/),
      expect.stringMatching(/^https:\/\/id\.example\.eu\/avatars\/v1\/\d+-49\.svg$/),
    ]);
    setRuntimeConfig(null);
  });

  it('shows the avatar of someone just invited without a page refresh', async () => {
    setRuntimeConfig(parseRuntimeConfig({ auth: { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web', identityProvider: 'weldid' } }));
    const pagination = { totalCount: 0, hasMore: false, cursor: null };
    getMock.mockResolvedValueOnce({ data: [], pagination });
    const { result } = renderHook(() => useWorkspaceMemberDirectory(true, { staleTime: 60_000 }), { wrapper });
    await waitFor(() => expect(result.current.data?.data).toHaveLength(0));

    getMock.mockResolvedValueOnce({
      data: [{ userId: 'invited_dom@example.com', name: 'Dom', picture: null, status: 'PENDING' }],
      pagination,
    });
    await invalidateMemberDirectories(queryClient);
    await waitFor(() => expect(result.current.data?.data[0]?.letterAvatar).toMatch(/-44\.svg$/));
    setRuntimeConfig(null);
  });

  it('refetches the directory after a member changes role', async () => {
    getMock.mockResolvedValue({ data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } });
    const { result } = renderHook(
      () => ({ directory: useWorkspaceMemberDirectory(true, { staleTime: 60_000 }), role: useUpdateMemberRole() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.directory.isSuccess).toBe(true));
    await result.current.role.mutateAsync({ id: 'wm_1', data: { role: 'ADMIN' } });
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });

  it('serves a fresh directory from cache for the stale time it is given', async () => {
    getMock.mockResolvedValue({ data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } });
    const first = renderHook(() => useWorkspaceMemberDirectory(true, { staleTime: 60_000 }), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

    renderHook(() => useWorkspaceMemberDirectory(true, { staleTime: 60_000 }), { wrapper });
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('does not fetch while disabled', () => {
    renderHook(() => useWorkspaceMemberDirectory(false), { wrapper });
    expect(getMock).not.toHaveBeenCalled();
  });
});

describe('useInstallApp', () => {
  const install = async () => {
    const { result } = renderHook(() => useInstallApp(), { wrapper });
    return result.current.mutateAsync({ appCode: 'weldcrm', assignToAllMembers: true });
  };

  it('counts the app as installed when only the assigning fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    postMock.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error('500'));
    expect((await install()).assignFailed).toBe(true);
    expect(postMock).toHaveBeenLastCalledWith('/appstore/apps/weldcrm/assign-all-members', {});
  });

  it('still fails when the install itself does', async () => {
    postMock.mockRejectedValueOnce(new Error('500'));
    await expect(install()).rejects.toThrow('500');
    expect(postMock).toHaveBeenCalledTimes(1);
  });
});
