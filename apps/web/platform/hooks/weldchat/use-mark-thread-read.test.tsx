import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Handler = (event: { event: string; data?: Record<string, unknown> }) => void;

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  topics: new Map<string, (event: never) => void>(),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ post: mocks.post }) }),
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me' }),
}));
vi.mock('@weldsuite/realtime/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/realtime/react')>()),
  useTopic: (topic: string, handler: (event: never) => void) => {
    mocks.topics.set(topic, handler);
  },
}));

import { weldchatExtrasKeys } from '../queries/use-weldchat-extras-queries';
import { useMarkReadOnOpen } from './use-mark-read-on-open';
import { useMarkThreadRead } from './use-mark-thread-read';

let hidden = false;
let queryClient: QueryClient;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

/** A notification the server has just stored, as it reaches the user's topic. */
function notify(actionUrl: string, category = 'weldchat') {
  act(() => (mocks.topics.get('notification.user_me') as Handler)({ event: 'created', data: { category, actionUrl } }));
}

function setHidden(value: boolean) {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

const activityIsStale = () => queryClient.getQueryState(weldchatExtrasKeys.activityUnread())?.isInvalidated;

beforeEach(() => {
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  mocks.post.mockReset().mockResolvedValue({ data: {} });
  mocks.topics.clear();
  queryClient = new QueryClient();
  queryClient.setQueryData(weldchatExtrasKeys.activityUnread(), { data: { count: 12 } });
});

afterEach(() => vi.restoreAllMocks());

describe('useMarkReadOnOpen', () => {
  it('reads the channel and refreshes the Activity badge', async () => {
    renderHook(() => useMarkReadOnOpen('ch_1'), { wrapper });
    await waitFor(() => expect(activityIsStale()).toBe(true));
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/channels/ch_1/read');
  });

  it('reads it again when a notification for it arrives, not for another', async () => {
    renderHook(() => useMarkReadOnOpen('ch_1'), { wrapper });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));

    notify('/weldchat/ch_2?messageId=msg_1');
    notify('/weldchat/ch_1', 'weldcrm');
    notify('/weldchat/ch_1?messageId=msg_1');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  });

  it('waits until the user is back on a tab in the background', async () => {
    renderHook(() => useMarkReadOnOpen('ch_1'), { wrapper });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));

    setHidden(true);
    notify('/weldchat/ch_1?messageId=msg_1');
    await act(async () => {});
    expect(mocks.post).toHaveBeenCalledTimes(1);

    setHidden(false);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));

    // Nothing new since: coming back again reads nothing.
    setHidden(true);
    setHidden(false);
    await act(async () => {});
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });
});

describe('useMarkThreadRead', () => {
  it('reads the thread and refreshes the Activity badge', async () => {
    renderHook(() => useMarkThreadRead('ch_1', 'msg_1'), { wrapper });
    await waitFor(() => expect(activityIsStale()).toBe(true));
    expect(mocks.post).toHaveBeenCalledWith('/channels/ch_1/read', { threadParentMessageId: 'msg_1' });
  });

  it('does nothing without a thread to read', async () => {
    renderHook(() => useMarkThreadRead(null, 'msg_1'), { wrapper });
    notify('/weldchat/ch_1?messageId=msg_1');
    await act(async () => {});
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
