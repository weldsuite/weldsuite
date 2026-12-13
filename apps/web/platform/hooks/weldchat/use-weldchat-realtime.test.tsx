import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import type { RoomClient } from '@weldsuite/realtime/client';
import { weldchatKeys, type ChatMessage } from '../queries/use-weldchat-queries';
import { useWeldChatRealtime } from './use-weldchat-realtime';

const CHANNEL = 'ch_general';

type Handler = (event: Record<string, unknown>) => void;
type MessagesCache = InfiniteData<{ data?: { messages?: ChatMessage[] } }, string | undefined>;

/** A room client whose events the test sends itself. */
function fakeRoom() {
  const handlers = new Map<string, Handler>();
  const client = {
    on: (event: string, handler: Handler) => {
      handlers.set(event, handler);
      return () => handlers.delete(event);
    },
  } as unknown as RoomClient;
  const send = (event: string, data: Record<string, unknown>) => handlers.get(event)?.(data);
  return { client, send };
}

function setup(transcript?: Record<string, unknown>) {
  const queryClient = new QueryClient();
  const cache: MessagesCache = {
    pages: [{ data: { messages: [{ id: 'msg_clip', attachments: [{ id: 'att_clip', clipType: 'audio', transcript }] }] } }],
    pageParams: [undefined],
  };
  queryClient.setQueryData(weldchatKeys.messages(CHANNEL), cache);
  const room = fakeRoom();
  renderHook(() => useWeldChatRealtime(room.client, { channelId: CHANNEL }), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  const clip = () =>
    queryClient.getQueryData<MessagesCache>(weldchatKeys.messages(CHANNEL))?.pages[0]?.data?.messages?.[0]?.attachments?.[0];
  return { send: room.send, clip };
}

describe('useWeldChatRealtime clip transcripts', () => {
  it('puts a clip transcript update on the message', () => {
    const { send, clip } = setup({ status: 'processing' });
    send('clip:transcript:updated', { messageId: 'msg_clip', attachmentId: 'att_clip', transcript: { status: 'completed', fullText: 'Hi' } });
    expect(clip()?.transcript).toEqual({ status: 'completed', fullText: 'Hi' });
  });

  it('clears the transcript on null, when a run could not start', () => {
    const { send, clip } = setup({ status: 'processing' });
    send('clip:transcript:updated', { messageId: 'msg_clip', attachmentId: 'att_clip', transcript: null });
    expect(clip()?.transcript).toBeUndefined();
  });

  it('ignores a transcript that is not an object', () => {
    const { send, clip } = setup({ status: 'processing' });
    send('clip:transcript:updated', { messageId: 'msg_clip', attachmentId: 'att_clip', transcript: 'done' });
    expect(clip()?.transcript).toEqual({ status: 'processing' });
  });
});
