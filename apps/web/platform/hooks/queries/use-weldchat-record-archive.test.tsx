import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useSetRecordChatArchived, weldchatKeys } from './use-weldchat-queries';

const patchMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ patch: (...args: unknown[]) => patchMock(...args) }) }),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ userId: 'user_1' }),
  useUser: () => ({ user: null }),
}));

const listKey = weldchatKeys.recordChatList(undefined, 'following', '', 'recent');
const input = { entityType: 'task', entityId: 'tsk/1', channelId: 'ch_1', isArchived: true };

function setup() {
  const client = new QueryClient();
  client.setQueryData(listKey, {
    pages: [{ data: [{ id: 'ch_1', isArchived: false, isArchivedForMe: false }, { id: 'ch_2', isArchived: false }] }],
    pageParams: [undefined],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSetRecordChatArchived(), { wrapper });
  const rows = () => client.getQueryData<{ pages: Array<{ data: unknown[] }> }>(listKey)?.pages[0].data;
  return { result, rows };
}

describe('useSetRecordChatArchived', () => {
  beforeEach(() => {
    patchMock.mockReset();
  });

  it('archives the chat for the user, without marking it closed for everyone', async () => {
    patchMock.mockResolvedValue({ data: { id: 'ch_1', isArchivedForMe: true } });
    const { result, rows } = setup();
    await act(async () => {
      await result.current.mutateAsync(input);
    });
    expect(patchMock).toHaveBeenCalledWith('/chat-entity-channels/task/tsk%2F1/archive', { isArchived: true });
    expect(rows()).toEqual([
      { id: 'ch_1', isArchived: false, isArchivedForMe: true },
      { id: 'ch_2', isArchived: false },
    ]);
  });

  it('puts the row back when the server refuses', async () => {
    patchMock.mockRejectedValue(new Error('offline'));
    const { result, rows } = setup();
    act(() => result.current.mutate(input));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(rows()?.[0]).toEqual({ id: 'ch_1', isArchived: false, isArchivedForMe: false });
  });
});
