/**
 * A reply that failed to send stays on its ticket until it is sent or removed,
 * whatever is read from the server in the meantime.
 */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DeskMessage } from './use-desk-queries';

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));

import { useDeskConversation, useDiscardDeskMessage, useReplyToDeskConversation, withUnsentMessages } from './use-desk-queries';

const question: DeskMessage = {
  id: 'dmsg_1',
  createdAt: '2026-12-19T09:00:00.000Z',
  conversationId: 'dconv_1',
  kind: 'message',
  body: 'Where is my order?',
  authorType: 'visitor',
  authorId: null,
  attachments: null,
  metadata: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  client.get.mockImplementation(async () => ({ data: { id: 'dconv_1', messages: [question] } }));
});

function setup() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return renderHook(
    () => ({ ticket: useDeskConversation('dconv_1'), reply: useReplyToDeskConversation(), discard: useDiscardDeskMessage() }),
    { wrapper },
  ).result;
}

const send = { id: 'dconv_1', data: { kind: 'message' as const, body: 'On its way' }, authorId: 'user_1', clientId: 'tmp_1' };

async function failedReply() {
  const hook = setup();
  await waitFor(() => expect(hook.current.ticket.data).toBeDefined());
  client.post.mockRejectedValueOnce(new Error('offline'));
  await act(() => hook.current.reply.mutateAsync(send).catch(() => undefined));
  const messages = () => hook.current.ticket.data!.data.messages;
  await waitFor(() => expect(messages().at(-1)?.pending).toBe('failed'));
  return { hook, messages };
}

describe('a reply that failed to send', () => {
  it('is still there after the ticket is read again', async () => {
    const { hook, messages } = await failedReply();
    await act(() => hook.current.ticket.refetch());
    expect(messages().at(-1)).toMatchObject({ body: 'On its way', pending: 'failed', clientId: 'tmp_1' });
  });

  it('goes once it is sent again', async () => {
    const { hook, messages } = await failedReply();
    const stored = { ...question, id: 'dmsg_2', body: 'On its way', authorType: 'agent' as const, authorId: 'user_1' };
    client.post.mockResolvedValueOnce({ data: { conversation: { id: 'dconv_1' }, message: stored } });
    await act(() => hook.current.reply.mutateAsync(send));
    client.get.mockResolvedValueOnce({ data: { id: 'dconv_1', messages: [question, stored] } });
    await act(() => hook.current.ticket.refetch());
    expect(messages().map((m) => m.id)).toEqual(['dmsg_1', 'dmsg_2']);
  });

  it('goes when it is removed', async () => {
    const { hook, messages } = await failedReply();
    act(() => hook.current.discard(messages().at(-1)!));
    await waitFor(() => expect(messages()).toHaveLength(1));
    await act(() => hook.current.ticket.refetch());
    expect(messages()).toHaveLength(1);
  });
});

describe('withUnsentMessages', () => {
  const pending = (state: 'sending' | 'failed'): DeskMessage => ({
    ...question,
    id: 'tmp_1',
    clientId: 'tmp_1',
    body: 'On its way',
    authorType: 'agent',
    authorId: 'user_1',
    createdAt: '2026-12-19T10:00:00.000Z',
    pending: state,
  });

  it('keeps a message that is still on its way', () => {
    expect(withUnsentMessages([question], [pending('sending')], () => true)).toEqual([question, pending('sending')]);
  });

  it('calls one left behind by a reload not sent', () => {
    expect(withUnsentMessages([question], [pending('sending')], () => false).at(-1)?.pending).toBe('failed');
  });

  const stored = (id: string, createdAt: string): DeskMessage => ({
    ...question,
    id,
    body: 'On its way',
    authorType: 'agent',
    authorId: 'user_1',
    createdAt,
  });

  it('drops one the server did get, whatever the browser clock says', () => {
    for (const createdAt of ['2026-12-19T09:50:00.000Z', '2026-12-19T10:10:00.000Z']) {
      const arrived = stored('dmsg_2', createdAt);
      expect(withUnsentMessages([question, arrived], [question, pending('failed')], () => false)).toEqual([question, arrived]);
    }
  });

  it('keeps one with the same text as a reply that was sent before or after it', () => {
    const before = stored('dmsg_2', '2026-12-19T10:10:00.000Z');
    expect(withUnsentMessages([before], [before, pending('failed')], () => false)).toHaveLength(2);
    const after = stored('dmsg_3', '2026-12-19T10:10:00.000Z');
    const shown = [pending('failed'), { ...after, clientId: 'tmp_2' }];
    expect(withUnsentMessages([after], shown, () => false)).toHaveLength(2);
  });

  it('lets one stored message stand for one reply only', () => {
    const second = { ...pending('failed'), id: 'tmp_2', clientId: 'tmp_2' };
    const arrived = stored('dmsg_2', '2026-12-19T10:00:00.000Z');
    expect(withUnsentMessages([arrived], [pending('failed'), second], () => false)).toEqual([arrived, second]);
  });
});
