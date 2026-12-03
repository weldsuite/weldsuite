import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mailGroups = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailGroups }) }));

import { mailKeys } from './mail-keys';
import { useCreateMailGroup, useDeleteMailGroup, useMailGroups, useUpdateMailGroup } from './use-mail-group-queries';

let client: QueryClient;

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function invalidatedKeys() {
  const spy = vi.spyOn(client, 'invalidateQueries');
  return () => spy.mock.calls.map(([filters]) => filters?.queryKey);
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const fn of Object.values(mailGroups)) fn.mockReset();
  mailGroups.list.mockResolvedValue({ data: [{ id: 'mgrp_1' }] });
  mailGroups.create.mockResolvedValue({ data: { id: 'mgrp_2' } });
  mailGroups.update.mockResolvedValue({ data: { id: 'mgrp_1' } });
  mailGroups.delete.mockResolvedValue(undefined);
});

describe('mail group hooks', () => {
  it('loads the groups under the groups key', async () => {
    const { result } = renderHook(() => useMailGroups(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ data: [{ id: 'mgrp_1' }] }));
    expect(mailGroups.list).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(mailKeys.groups())).toEqual({ data: [{ id: 'mgrp_1' }] });
  });

  it('does not load them when disabled', () => {
    renderHook(() => useMailGroups(false), { wrapper });
    expect(mailGroups.list).not.toHaveBeenCalled();
  });

  it('creates a group and refreshes every group list', async () => {
    const keys = invalidatedKeys();
    const { result } = renderHook(() => useCreateMailGroup(), { wrapper });
    const input = { name: 'Info', email: 'info@acme.nl', memberAccountIds: ['macc_1'] };
    await act(() => result.current.mutateAsync(input));
    expect(mailGroups.create).toHaveBeenCalledWith(input);
    expect(keys()).toEqual([mailKeys.groupsAll()]);
  });

  it('updates a group by id with only the changed fields', async () => {
    const keys = invalidatedKeys();
    const { result } = renderHook(() => useUpdateMailGroup(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 'mgrp_1', isActive: false }));
    expect(mailGroups.update).toHaveBeenCalledWith('mgrp_1', { isActive: false });
    expect(keys()).toEqual([mailKeys.groupsAll()]);
  });

  it('deletes a group and refreshes every group list', async () => {
    const keys = invalidatedKeys();
    const { result } = renderHook(() => useDeleteMailGroup(), { wrapper });
    await act(() => result.current.mutateAsync('mgrp_1'));
    expect(mailGroups.delete).toHaveBeenCalledWith('mgrp_1');
    expect(keys()).toEqual([mailKeys.groupsAll()]);
  });
});
