import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';
import {
  fetchChannelList,
  mergeMessageIntoCache,
  resetThreadReplyCountTracking,
  updateClipTranscriptInCache,
  useDmByUser,
  useSendMessage,
  useTranscribeClip,
  useVoteOnPoll,
  updateMessageInCache,
  weldchatKeys,
  type ChatMessage,
} from './use-weldchat-queries';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';

const postMock = vi.fn();
const getMock = vi.fn();
const putMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({
      post: (...args: unknown[]) => postMock(...args),
      get: (...args: unknown[]) => getMock(...args),
      put: (...args: unknown[]) => putMock(...args),
    }),
  }),
}));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me' }),
  useUser: () => ({ user: { fullName: 'Me', firstName: 'Me', imageUrl: null } }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const CHANNEL = 'ch_general';

type MessagesCache = InfiniteData<{ data?: { messages?: ChatMessage[] } }, string | undefined>;

function seedChannel(client: QueryClient, messages: ChatMessage[]) {
  const cache: MessagesCache = {
    pages: [{ data: { messages } }],
    pageParams: [undefined],
  };
  client.setQueryData(weldchatKeys.messages(CHANNEL), cache);
}

function channelMessages(client: QueryClient): ChatMessage[] {
  const cache = client.getQueryData<MessagesCache>(weldchatKeys.messages(CHANNEL));
  return cache?.pages.flatMap((p) => p.data?.messages ?? []) ?? [];
}

function parentOf(client: QueryClient, id: string): ChatMessage | undefined {
  return channelMessages(client).find((m) => m.id === id);
}

const parent: ChatMessage = {
  id: 'msg_parent',
  channelId: CHANNEL,
  content: 'Parent message',
  authorId: 'user_me',
  threadReplyCount: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
};

const reply: ChatMessage = {
  id: 'msg_reply',
  channelId: CHANNEL,
  content: 'Thread reply test',
  authorId: 'user_me',
  parentId: 'msg_parent',
  createdAt: '2026-01-01T10:01:00.000Z',
};

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('fetchChannelList', () => {
  type Page = { data: { id: string }[]; pagination: { totalCount: number; hasMore: boolean; cursor: string | null } };

  function fakeClient(pages: Page[]) {
    const urls: string[] = [];
    let call = 0;
    const client = {
      get: async <T,>(url: string): Promise<T> => {
        urls.push(url);
        return pages[call++] as T;
      },
    };
    return { client, urls };
  }

  it('asks only for public and private channels, a full page at a time', async () => {
    const { client, urls } = fakeClient([
      { data: [{ id: 'ch_a' }], pagination: { totalCount: 1, hasMore: false, cursor: null } },
    ]);
    const result = await fetchChannelList(client);
    expect(urls).toHaveLength(1);
    const params = new URL(urls[0]!, 'http://x').searchParams;
    expect(params.get('types')).toBe('public,private');
    expect(params.get('limit')).toBe('100');
    expect(params.has('cursor')).toBe(false);
    expect(result.data.map((c) => c.id)).toEqual(['ch_a']);
  });

  it('follows the cursor so no channel drops off after the first page', async () => {
    const { client, urls } = fakeClient([
      { data: [{ id: 'ch_1' }, { id: 'ch_2' }], pagination: { totalCount: 3, hasMore: true, cursor: 'ch_2' } },
      { data: [{ id: 'ch_3' }], pagination: { totalCount: 3, hasMore: false, cursor: null } },
    ]);
    const result = await fetchChannelList(client);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]!, 'http://x').searchParams.get('cursor')).toBe('ch_2');
    expect(result.data.map((c) => c.id)).toEqual(['ch_1', 'ch_2', 'ch_3']);
    expect(result.pagination).toEqual({ totalCount: 3, hasMore: false, cursor: null });
  });
});

describe('mergeMessageIntoCache', () => {
  beforeEach(() => {
    resetThreadReplyCountTracking();
  });

  it('appends a top-level message to the channel timeline', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    const next: ChatMessage = { id: 'msg_next', channelId: CHANNEL, content: 'Hello', createdAt: '2026-01-01T10:05:00.000Z' };
    mergeMessageIntoCache(client, CHANNEL, next);

    expect(channelMessages(client).map((m) => m.id)).toEqual(['msg_next', 'msg_parent']);
  });

  it('never inserts a thread reply into the channel timeline', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    mergeMessageIntoCache(client, CHANNEL, reply);

    expect(channelMessages(client).map((m) => m.id)).toEqual(['msg_parent']);
  });

  it('bumps the parent reply count instead', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    mergeMessageIntoCache(client, CHANNEL, reply);

    const updated = parentOf(client, 'msg_parent');
    expect(updated?.threadReplyCount).toBe(1);
    expect(updated?.threadLastReplyAt).toBe(reply.createdAt);
  });

  it('counts a reply once when it arrives both from the mutation and the realtime echo', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    mergeMessageIntoCache(client, CHANNEL, reply);
    mergeMessageIntoCache(client, CHANNEL, { ...reply });

    expect(parentOf(client, 'msg_parent')?.threadReplyCount).toBe(1);
    expect(channelMessages(client)).toHaveLength(1);
  });

  it('counts distinct replies separately', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    mergeMessageIntoCache(client, CHANNEL, reply);
    mergeMessageIntoCache(client, CHANNEL, { ...reply, id: 'msg_reply_2', content: 'Second' });

    expect(parentOf(client, 'msg_parent')?.threadReplyCount).toBe(2);
  });

  it('leaves the channel cache alone when the parent is not loaded', () => {
    const client = newClient();
    seedChannel(client, [{ id: 'msg_other', channelId: CHANNEL, content: 'Other' }]);

    mergeMessageIntoCache(client, CHANNEL, reply);

    expect(channelMessages(client).map((m) => m.id)).toEqual(['msg_other']);
  });

  it('adds the reply to a loaded thread cache and swaps out the optimistic row', () => {
    const client = newClient();
    seedChannel(client, [parent]);
    const threadKey = weldchatKeys.threadMessages(CHANNEL, 'msg_parent');
    client.setQueryData(threadKey, {
      data: [{ id: 'opt_1', content: reply.content, parentId: 'msg_parent', _optimistic: true }],
    });

    mergeMessageIntoCache(client, CHANNEL, reply);
    mergeMessageIntoCache(client, CHANNEL, { ...reply });

    const thread = client.getQueryData<{ data: ChatMessage[] }>(threadKey);
    expect(thread?.data.map((m) => m.id)).toEqual(['msg_reply']);
  });

  it('does not create a thread cache for a thread that was never loaded', () => {
    const client = newClient();
    seedChannel(client, [parent]);

    mergeMessageIntoCache(client, CHANNEL, reply);

    expect(client.getQueryData(weldchatKeys.threadMessages(CHANNEL, 'msg_parent'))).toBeUndefined();
  });
});

describe('useSendMessage', () => {
  beforeEach(() => {
    resetThreadReplyCountTracking();
    postMock.mockReset();
  });

  function wrapperFor(client: QueryClient) {
    return function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };
  }

  it('keeps an optimistic thread reply out of the channel timeline and leaves the reply count at one', async () => {
    const client = newClient();
    seedChannel(client, [parent]);
    const threadKey = weldchatKeys.threadMessages(CHANNEL, 'msg_parent');
    client.setQueryData(threadKey, { data: [] });

    let resolvePost: (value: { data: ChatMessage }) => void = () => {};
    postMock.mockReturnValue(new Promise((resolve) => { resolvePost = resolve; }));

    const { result } = renderHook(() => useSendMessage(), { wrapper: wrapperFor(client) });

    act(() => {
      result.current.mutate({
        channelId: CHANNEL,
        content: reply.content ?? '',
        parentId: 'msg_parent',
        _optimisticId: 'opt_1',
      });
    });

    // Optimistic phase: shown in the thread, absent from the channel.
    await waitFor(() => {
      const thread = client.getQueryData<{ data: ChatMessage[] }>(threadKey);
      expect(thread?.data.map((m) => m.id)).toEqual(['opt_1']);
    });
    expect(channelMessages(client).map((m) => m.id)).toEqual(['msg_parent']);

    // Server confirms, then the realtime echo of the same reply arrives too.
    await act(async () => {
      resolvePost({ data: reply });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    mergeMessageIntoCache(client, CHANNEL, { ...reply });

    expect(channelMessages(client).map((m) => m.id)).toEqual(['msg_parent']);
    expect(parentOf(client, 'msg_parent')?.threadReplyCount).toBe(1);
  });

  it('still adds a top-level message optimistically to the channel timeline', async () => {
    const client = newClient();
    seedChannel(client, [parent]);
    postMock.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useSendMessage(), { wrapper: wrapperFor(client) });

    act(() => {
      result.current.mutate({ channelId: CHANNEL, content: 'Top level', _optimisticId: 'opt_top' });
    });

    await waitFor(() => {
      expect(channelMessages(client).map((m) => m.id)).toEqual(['opt_top', 'msg_parent']);
    });
  });
});

describe('polls', () => {
  const wrapperFor = (client: QueryClient) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };
  const pollMessage = (extra: Partial<ChatMessage> = {}): ChatMessage => ({
    ...parent,
    id: 'msg_poll',
    metadata: {
      ref: 1,
      poll: {
        multiple: false,
        options: [
          { id: '1', text: 'Yes', votes: ['user_me', 'user_zed'] },
          { id: '2', text: 'No', votes: [] },
        ],
      },
    },
    ...extra,
  });
  const votesOf = (message: ChatMessage | undefined) =>
    (message?.metadata as { poll: { options: { votes: string[] }[] } }).poll.options.map((option) => option.votes);

  beforeEach(() => {
    postMock.mockReset();
    putMock.mockReset();
  });

  it('moves your vote at once, leaving the other votes and messages alone', async () => {
    const client = newClient();
    seedChannel(client, [parent, pollMessage()]);
    putMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useVoteOnPoll(), { wrapper: wrapperFor(client) });

    act(() => result.current.mutate({ channelId: CHANNEL, messageId: 'msg_poll', optionIds: ['2'] }));

    await waitFor(() => expect(votesOf(parentOf(client, 'msg_poll'))).toEqual([['user_zed'], ['user_me']]));
    expect(parentOf(client, 'msg_poll')?.metadata).toMatchObject({ ref: 1 });
    expect(parentOf(client, 'msg_parent')).toEqual(parent);
    expect(putMock).toHaveBeenCalledWith('/chat-messages/msg_poll/poll-vote', { optionIds: ['2'] });
  });

  it('votes on a poll in a thread, and asks the server again when the vote is refused', async () => {
    const client = newClient();
    const threadKey = weldchatKeys.threadMessages(CHANNEL, 'msg_parent');
    client.setQueryData(threadKey, { data: [pollMessage({ parentId: 'msg_parent' })] });
    let refuse: (error: Error) => void = () => {};
    putMock.mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
    const { result } = renderHook(() => useVoteOnPoll(), { wrapper: wrapperFor(client) });

    act(() =>
      result.current.mutate({ channelId: CHANNEL, messageId: 'msg_poll', parentId: 'msg_parent', optionIds: [] }),
    );

    await waitFor(() =>
      expect(votesOf(client.getQueryData<{ data: ChatMessage[] }>(threadKey)?.data[0])).toEqual([['user_zed'], []]),
    );
    await act(async () => refuse(new Error('refused')));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryState(threadKey)?.isInvalidated).toBe(true);
  });

  it("shows someone else's vote in an open thread", () => {
    const client = newClient();
    const threadKey = weldchatKeys.threadMessages(CHANNEL, 'msg_parent');
    client.setQueryData(threadKey, { data: [reply, pollMessage({ parentId: 'msg_parent' })] });
    updateMessageInCache(client, CHANNEL, 'msg_poll', { metadata: { ref: 2 } });
    const thread = client.getQueryData<{ data: ChatMessage[] }>(threadKey);
    expect(thread?.data.map((message) => message.metadata)).toEqual([undefined, { ref: 2 }]);
  });

  it('shows a poll you post at once, without votes', async () => {
    const client = newClient();
    seedChannel(client, []);
    postMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useSendMessage(), { wrapper: wrapperFor(client) });
    act(() =>
      result.current.mutate({
        channelId: CHANNEL,
        content: 'Ship it?',
        poll: { options: [{ text: 'Yes' }, { text: 'No' }] },
        _optimisticId: 'opt_poll',
      }),
    );
    await waitFor(() => expect(votesOf(parentOf(client, 'opt_poll'))).toEqual([[], []]));
  });
});

describe('useDmByUser', () => {
  beforeEach(() => {
    getMock.mockReset();
  });

  it("doesn't retry chat-api's 409 for someone who hasn't accepted their invitation", async () => {
    getMock.mockRejectedValue(
      new ApiError('conflict', 409, {
        error: { code: 'CONFLICT', message: 'x', details: { reason: 'invitation_pending' } },
      }),
    );
    const client = new QueryClient();
    const { result } = renderHook(() => useDmByUser('invited_bob@example.com'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('/chat-dm/invited_bob@example.com');
  });
});

describe('useTranscribeClip', () => {
  const clipIds = { channelId: CHANNEL, messageId: 'msg_clip', attachmentId: 'att_clip' };

  function clipMessage(transcript?: Record<string, unknown>, parentId?: string): ChatMessage {
    return { id: 'msg_clip', channelId: CHANNEL, parentId, attachments: [{ id: 'att_clip', clipType: 'audio', transcript }] };
  }

  function clipTranscript(client: QueryClient) {
    return parentOf(client, 'msg_clip')?.attachments?.[0]?.transcript;
  }

  function renderTranscribe(client: QueryClient) {
    return renderHook(() => useTranscribeClip(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
  }

  beforeEach(() => {
    postMock.mockReset();
    vi.mocked(toast.error).mockClear();
  });

  it('shows the clip as processing before the request answers, and keeps a result that arrives first', async () => {
    const client = newClient();
    seedChannel(client, [clipMessage({ status: 'failed' })]);
    let answer: (value: unknown) => void = () => {};
    postMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result } = renderTranscribe(client);

    act(() => result.current.mutate(clipIds));

    await waitFor(() => expect(clipTranscript(client)).toEqual({ status: 'processing' }));
    expect(postMock).toHaveBeenCalledWith('/chat-clips/ch_general', { messageId: 'msg_clip', attachmentId: 'att_clip' });

    // The run fails at once: its update arrives before the request's answer.
    updateClipTranscriptInCache(client, CHANNEL, 'msg_clip', 'att_clip', { status: 'failed', errorMessage: 'rejected' });
    await act(async () => answer({ data: { status: 'processing' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(clipTranscript(client)).toEqual({ status: 'failed', errorMessage: 'rejected' });
  });

  it("puts the clip back and shows the server's reason when the request is refused", async () => {
    const client = newClient();
    seedChannel(client, [clipMessage({ status: 'failed' })]);
    const refusal = new ApiError('Not enough credits', 402, { error: { code: 'PAYMENT_REQUIRED', message: 'Not enough credits' } });
    postMock.mockRejectedValue(refusal);
    const { result } = renderTranscribe(client);

    act(() => result.current.mutate(clipIds));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(clipTranscript(client)).toEqual({ status: 'failed' });
    expect(toast.error).toHaveBeenCalledWith(refusal.message);
  });

  it('clears a thread reply\'s transcript again when the request fails, with the generic message', async () => {
    const client = newClient();
    const threadKey = weldchatKeys.threadMessages(CHANNEL, 'msg_parent');
    client.setQueryData(threadKey, { data: [clipMessage(undefined, 'msg_parent')] });
    postMock.mockRejectedValue(new Error('network down'));
    const { result } = renderTranscribe(client);
    const threadClip = () => client.getQueryData<{ data: ChatMessage[] }>(threadKey)?.data[0]?.attachments?.[0];

    act(() => result.current.mutate(clipIds));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(threadClip()?.transcript).toBeUndefined();
    expect(toast.error).toHaveBeenCalledWith(en.weldchat.clipPlayer.transcriptFailed);
  });
});
