/** The reminder on a thread is read once and read again after it is set or removed. */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ ofThread: vi.fn(), create: vi.fn(), cancel: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ mailFollowUps: api }),
  useAppApiClient: () => ({ getClient: vi.fn() }),
}));

import { useCancelMailFollowUp, useSetMailFollowUp, useThreadFollowUp } from './use-mail-queries';

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const REMINDER = { id: 'mfu_1', remindAt: '2026-12-29T12:00:00.000Z' };

beforeEach(() => {
  api.ofThread.mockReset().mockResolvedValue({ data: null });
  api.create.mockReset().mockResolvedValue({ data: REMINDER });
  api.cancel.mockReset().mockResolvedValue({});
});

const renderReminder = (accountId = 'acc', threadId = 'thr') =>
  renderHook(
    () => ({
      reminder: useThreadFollowUp(accountId, threadId),
      set: useSetMailFollowUp(),
      cancel: useCancelMailFollowUp(),
    }),
    { wrapper: makeWrapper() },
  ).result;

describe('the reminder on a thread', () => {
  it('shows after it is set and is gone after it is removed', async () => {
    const result = renderReminder();
    await waitFor(() => expect(result.current.reminder.data).toBeNull());
    expect(api.ofThread).toHaveBeenCalledWith('acc', 'thr');

    api.ofThread.mockResolvedValue({ data: REMINDER });
    const input = { messageId: 'msg_1', remindAt: REMINDER.remindAt };
    await act(async () => {
      await result.current.set.mutateAsync(input);
    });
    expect(api.create).toHaveBeenCalledWith(input);
    await waitFor(() => expect(result.current.reminder.data).toEqual(REMINDER));

    api.ofThread.mockResolvedValue({ data: null });
    await act(async () => {
      await result.current.cancel.mutateAsync('mfu_1');
    });
    expect(api.cancel).toHaveBeenCalledWith('mfu_1');
    await waitFor(() => expect(result.current.reminder.data).toBeNull());
  });

  it('is not asked for without a thread', () => {
    renderReminder('acc', '');
    expect(api.ofThread).not.toHaveBeenCalled();
  });
});
