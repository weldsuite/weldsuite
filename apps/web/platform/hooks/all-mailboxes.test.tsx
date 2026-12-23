/** The hooks with their own mailbox query (not `mailKeys.accounts()`) also list every page. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useMailAppSettings } from '@/hooks/queries/use-app-settings-queries';
import { useEmailAccounts } from '@/hooks/use-workflow-editor-data';

const getMock = vi.fn();
const listMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: getMock }) }),
  useAppApi: () => ({
    mailAccounts: { list: listMock },
    mailDomains: { list: async () => ({ data: [] }) },
  }),
}));

const first = { data: [{ id: 'a1', email: 'one@acme.test', name: 'One', displayName: null }], pagination: { totalCount: 2, hasMore: true, cursor: 'a1' } };
const last = { data: [{ id: 'a2', email: 'two@acme.test', name: 'Two', displayName: 'Second' }], pagination: { totalCount: 2, hasMore: false, cursor: null } };

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('mailbox lists outside the shared cache', () => {
  beforeEach(() => {
    getMock.mockReset().mockResolvedValueOnce(first).mockResolvedValueOnce(last);
    listMock.mockReset().mockResolvedValueOnce(first).mockResolvedValueOnce(last);
  });

  it('gives the workflow editor every active mailbox', async () => {
    const { result } = renderHook(() => useEmailAccounts(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      { id: 'a1', email: 'one@acme.test', displayName: 'One' },
      { id: 'a2', email: 'two@acme.test', displayName: 'Second' },
    ]);
    expect(getMock.mock.calls.map(([url]) => url)).toEqual([
      '/mail-accounts?status=active&limit=100',
      '/mail-accounts?status=active&limit=100&cursor=a1',
    ]);
  });

  it('gives the WeldMail settings every mailbox the admin manages', async () => {
    const { result } = renderHook(() => useMailAppSettings(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.accounts.map((account) => account.id)).toEqual(['a1', 'a2']);
    expect(listMock).toHaveBeenLastCalledWith({ scope: 'manage', limit: 100, cursor: 'a1' });
  });
});
