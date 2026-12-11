import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { DrivePublicLink, DrivePublicLinkState } from '@weldsuite/core-api-client/schemas/drive-links';

const api = vi.hoisted(() => ({
  files: {
    publicLink: vi.fn(),
    savePublicLink: vi.fn(),
    deletePublicLink: vi.fn(),
  },
  drive: {
    settings: vi.fn(),
    updateSettings: vi.fn(),
  },
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://api.example.test' }));

import {
  useDeleteDrivePublicLink,
  useDrivePublicLink,
  useDrivePublicLinkView,
  useDriveSettings,
  useSaveDrivePublicLink,
  useUnlockDrivePublicLink,
  useUpdateDriveSettings,
} from './use-drive-queries';

const link: DrivePublicLink = {
  id: 'dlk_1',
  fileId: 'fil_1',
  token: 'dlk_1.mac',
  hasPassword: false,
  allowDownload: true,
  expiresAt: null,
  expired: false,
  viewCount: 0,
  downloadCount: 0,
  lastViewedAt: null,
  createdById: 'usr_1',
  createdAt: '2026-12-11T00:00:00Z',
  updatedAt: '2026-12-11T00:00:00Z',
};
/** The hooks' query keys. */
const linkKey = (fileId: string) => ['drive', 'public-link', fileId];
const settingsKey = ['drive', 'settings'];

const noLink: DrivePublicLinkState = { allowed: true, linkable: true, configured: true, link: null };

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper: Wrapper };
}

describe('public link hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads a file’s link, and only when asked to', async () => {
    api.files.publicLink.mockResolvedValue({ data: noLink });
    const { wrapper } = setup();

    const off = renderHook(() => useDrivePublicLink('fil_1', false), { wrapper });
    expect(off.result.current.fetchStatus).toBe('idle');
    const none = renderHook(() => useDrivePublicLink(null), { wrapper });
    expect(none.result.current.fetchStatus).toBe('idle');
    expect(api.files.publicLink).not.toHaveBeenCalled();

    const { result } = renderHook(() => useDrivePublicLink('fil_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(noLink));
    expect(api.files.publicLink).toHaveBeenCalledWith('fil_1');
  });

  it('puts a saved link into the file’s link state', async () => {
    api.files.savePublicLink.mockResolvedValue({ data: link });
    const { client, wrapper } = setup();
    client.setQueryData(linkKey('fil_1'), noLink);

    const { result } = renderHook(() => useSaveDrivePublicLink(), { wrapper });
    await act(() => result.current.mutateAsync({ fileId: 'fil_1', input: { allowDownload: true } }));

    expect(api.files.savePublicLink).toHaveBeenCalledWith('fil_1', { allowDownload: true });
    expect(client.getQueryData(linkKey('fil_1'))).toEqual({ ...noLink, link });
  });

  it('leaves a link state it never read alone', async () => {
    api.files.savePublicLink.mockResolvedValue({ data: link });
    const { client, wrapper } = setup();

    const { result } = renderHook(() => useSaveDrivePublicLink(), { wrapper });
    await act(() => result.current.mutateAsync({ fileId: 'fil_1', input: {} }));

    expect(client.getQueryData(linkKey('fil_1'))).toBeUndefined();
  });

  it('clears the link when it is turned off', async () => {
    api.files.deletePublicLink.mockResolvedValue(undefined);
    const { client, wrapper } = setup();
    client.setQueryData(linkKey('fil_1'), { ...noLink, link });

    const { result } = renderHook(() => useDeleteDrivePublicLink(), { wrapper });
    await act(() => result.current.mutateAsync('fil_1'));

    expect(api.files.deletePublicLink).toHaveBeenCalledWith('fil_1');
    expect(client.getQueryData(linkKey('fil_1'))).toEqual(noLink);
  });
});

describe('WeldDrive settings hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the settings', async () => {
    api.drive.settings.mockResolvedValue({ data: { allowPublicLinks: true } });
    const { wrapper } = setup();

    const { result } = renderHook(() => useDriveSettings(), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ allowPublicLinks: true }));
  });

  it('stores the new settings and reads every file’s link state again', async () => {
    api.drive.updateSettings.mockResolvedValue({ data: { allowPublicLinks: false } });
    const { client, wrapper } = setup();
    client.setQueryData(linkKey('fil_1'), { ...noLink, link });
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    const { result } = renderHook(() => useUpdateDriveSettings(), { wrapper });
    await act(() => result.current.mutateAsync({ allowPublicLinks: false }));

    expect(api.drive.updateSettings).toHaveBeenCalledWith({ allowPublicLinks: false });
    expect(client.getQueryData(settingsKey)).toEqual({ allowPublicLinks: false });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['drive', 'public-link'] });
    expect(client.getQueryState(linkKey('fil_1'))?.isInvalidated).toBe(true);
  });
});

describe('visitor hooks', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads what a link opens from the install’s API host, with the access token', async () => {
    const view = { needsPassword: false, allowDownload: true, expiresAt: null, file: null };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: view }), { status: 200 }));
    const { wrapper } = setup();

    const { result } = renderHook(() => useDrivePublicLinkView('dlk_1.mac', 'acc'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(view));
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.test/public/drive/links/dlk_1.mac?access=acc');
  });

  it('reads nothing without a token', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useDrivePublicLinkView('', null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trades the password for an access token', async () => {
    const access = { accessToken: 'acc', expiresAt: '2026-12-11T12:00:00Z' };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: access }), { status: 200 }));
    const { wrapper } = setup();

    const { result } = renderHook(() => useUnlockDrivePublicLink('dlk_1.mac'), { wrapper });
    const answer = await act(() => result.current.mutateAsync('secret1'));

    expect(answer).toEqual(access);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.test/public/drive/links/dlk_1.mac/unlock');
  });
});
