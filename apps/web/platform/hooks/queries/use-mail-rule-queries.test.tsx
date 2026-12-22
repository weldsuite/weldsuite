import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  useDeleteMailRule,
  useMailRules,
  useSaveMailRule,
  useToggleMailRule,
} from './use-mail-rule-queries';

const mailRules = {
  list: vi.fn().mockResolvedValue({ data: [] }),
  create: vi.fn().mockResolvedValue({}),
  update: vi.fn().mockResolvedValue({}),
  toggle: vi.fn().mockResolvedValue({}),
  delete: vi.fn().mockResolvedValue({}),
};
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailRules }) }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const data = {
  accountId: 'a1',
  name: 'R',
  matchType: 'all' as const,
  conditions: [],
  actions: [],
  stopProcessing: false,
};

describe('mail rule hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient();
  });

  it('lists a mailbox’s rules, and only with a mailbox', async () => {
    renderHook(() => useMailRules(undefined), { wrapper });
    expect(mailRules.list).not.toHaveBeenCalled();
    const { result } = renderHook(() => useMailRules('a1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mailRules.list).toHaveBeenCalledWith({ accountId: 'a1' });
  });

  it('creates a new rule and updates an existing one without moving it', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useSaveMailRule(), { wrapper });

    await act(() => result.current.mutateAsync({ data }));
    expect(mailRules.create).toHaveBeenCalledWith(data);

    await act(() => result.current.mutateAsync({ id: 'r1', data }));
    const { accountId: _moved, ...rest } = data;
    expect(mailRules.update).toHaveBeenCalledWith('r1', rest);
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('toggles and deletes a rule, then refreshes the list', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const toggle = renderHook(() => useToggleMailRule(), { wrapper });
    const remove = renderHook(() => useDeleteMailRule(), { wrapper });

    await act(() => toggle.result.current.mutateAsync('r1'));
    await act(() => remove.result.current.mutateAsync('r1'));
    expect(mailRules.toggle).toHaveBeenCalledWith('r1');
    expect(mailRules.delete).toHaveBeenCalledWith('r1');
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});
