/**
 * Email replies and forwards from the inbox: a reply all shows its Cc while it
 * sends, and a forward lands its "forwarded" line on the open thread.
 */

import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DeskConversation, DeskMessage } from './use-desk-queries';

const client = vi.hoisted(() => ({
  post: vi.fn(),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));

import { deskKeys, useForwardDeskConversation, useReplyToDeskConversation } from './use-desk-queries';

const email: DeskMessage = {
  id: 'dmsg_email',
  createdAt: '2026-12-19T09:00:00.000Z',
  conversationId: 'dconv_1',
  kind: 'message',
  body: 'I was charged twice.',
  authorType: 'visitor',
  authorId: null,
  attachments: null,
  metadata: null,
};

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const conversation = { id: 'dconv_1', channel: 'email', state: 'open', messages: [email] };
  queryClient.setQueryData(deskKeys.conversationDetail('dconv_1'), { data: conversation });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const thread = () =>
    queryClient.getQueryData<{ data: DeskConversation & { messages: DeskMessage[] } }>(
      deskKeys.conversationDetail('dconv_1'),
    )?.data;
  return { wrapper, thread };
}

describe('useForwardDeskConversation', () => {
  it('posts the forward and adds the forwarded line to the open thread', async () => {
    const forwarded: DeskMessage = {
      ...email,
      id: 'dmsg_forwarded',
      kind: 'event',
      body: 'Can you check this?',
      authorType: 'agent',
      authorId: 'user_1',
      metadata: { eventType: 'forwarded', to: ['billing@example.com'] },
    };
    client.post.mockResolvedValueOnce({
      data: { conversation: { id: 'dconv_1', lastMessageAt: '2026-12-19T10:00:00.000Z' }, message: forwarded },
    });
    const { wrapper, thread } = setup();
    const { result } = renderHook(() => useForwardDeskConversation(), { wrapper });

    const data = { messageId: 'dmsg_email', to: ['billing@example.com'], body: 'Can you check this?' };
    result.current.mutate({ id: 'dconv_1', data });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.post).toHaveBeenCalledWith('/desk/conversations/dconv_1/forward', data);
    expect(thread()?.messages.map((m) => m.id)).toEqual(['dmsg_email', 'dmsg_forwarded']);
    expect(thread()?.lastMessageAt).toBe('2026-12-19T10:00:00.000Z');
  });
});

describe('useReplyToDeskConversation', () => {
  it('shows a reply all with its Cc while it sends', async () => {
    let answer: (value: unknown) => void = () => undefined;
    client.post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { wrapper, thread } = setup();
    const { result } = renderHook(() => useReplyToDeskConversation(), { wrapper });

    result.current.mutate({
      id: 'dconv_1',
      data: { kind: 'message', body: 'Refunded.', cc: ['finance@example.com'] },
      authorId: 'user_1',
      clientId: 'tmp_1',
    });

    await waitFor(() => expect(thread()?.messages).toHaveLength(2));
    expect(thread()?.messages[1]).toMatchObject({
      clientId: 'tmp_1',
      pending: 'sending',
      metadata: { emailCc: ['finance@example.com'] },
    });
    answer({ data: { conversation: { id: 'dconv_1' }, message: { ...email, id: 'dmsg_reply', authorType: 'agent' } } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('keeps a reply without Cc free of email headers', async () => {
    client.post.mockReturnValueOnce(new Promise(() => undefined));
    const { wrapper, thread } = setup();
    const { result } = renderHook(() => useReplyToDeskConversation(), { wrapper });

    result.current.mutate({ id: 'dconv_1', data: { kind: 'note', body: 'Checked' }, clientId: 'tmp_2' });

    await waitFor(() => expect(thread()?.messages).toHaveLength(2));
    expect(thread()?.messages[1].metadata).toBeNull();
  });
});
