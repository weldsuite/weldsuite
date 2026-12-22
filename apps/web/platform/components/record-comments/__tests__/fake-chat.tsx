/**
 * A record's chat in memory, for tests of the comment cards. A test mocks the
 * chat API, its realtime room and the avatars with these:
 *
 *   vi.mock('@/lib/api/domains/weldchat-entity', async () => (await import('…/fake-chat')).chatApi());
 */
import { useState, type ReactNode } from 'react';
import { vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RecordCommentMessage } from '@weldsuite/app-api-client';

export const ME = { id: 'user_me', name: 'Ada Lovelace' };
export const PEOPLE = [
  { id: 'user_me', name: 'Ada Lovelace' },
  { id: 'user_grace', name: 'Grace Hopper' },
];

export const chat = {
  messages: [] as RecordCommentMessage[],
  /** The next writes (or reads) fail. */
  failing: false,
  /** Reads take until this is resolved. */
  held: null as Promise<void> | null,
  /** What the room calls when someone else says something. */
  room: {} as Record<string, () => void>,
};

let next = 0;

export function message(patch: Partial<RecordCommentMessage>): RecordCommentMessage {
  next += 1;
  const at = new Date(Date.UTC(2026, 0, 1, 9, next)).toISOString();
  return {
    id: `msg_${next}`,
    channelId: 'chn_1',
    authorId: ME.id,
    authorName: ME.name,
    authorAvatar: null,
    content: '',
    parentId: null,
    isEdited: false,
    reactions: null,
    mentions: null,
    metadata: null,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

/** The first comment of a thread. */
export const firstComment = (threadId: string, content: string, patch: Partial<RecordCommentMessage> = {}) =>
  message({ content, metadata: { anchor: { id: threadId } }, ...patch });

export function resetChat(messages: RecordCommentMessage[] = []): void {
  chat.messages = messages;
  chat.failing = false;
  chat.held = null;
}

function check(): void {
  if (chat.failing) throw new Error('The chat is not there');
}

export const chatApi = () => ({
  weldchatEntityApi: {
    getRecordComments: vi.fn(async () => {
      if (chat.held) await chat.held;
      check();
      return { channel: chat.messages.length ? { id: 'chn_1' } : null, messages: [...chat.messages] };
    }),
    sendEntityMessage: vi.fn(async (_type: string, _id: string, data: Partial<RecordCommentMessage>) => {
      check();
      chat.messages = [...chat.messages, message({ content: data.content, parentId: data.parentId ?? null, metadata: data.metadata ?? null, mentions: data.mentions ?? null })];
    }),
    editMessage: vi.fn(async (id: string, content: string) => {
      check();
      chat.messages = chat.messages.map((m) => (m.id === id ? { ...m, content, isEdited: true } : m));
    }),
    deleteMessage: vi.fn(async (id: string) => {
      check();
      chat.messages = chat.messages.filter((m) => m.id !== id);
    }),
  },
});

export const chatRoom = () => ({ useWeldChatRoom: () => ({ client: null }) });

export const chatRealtime = () => ({
  useWeldChatMessagesRealtime: (_client: unknown, _channel: unknown, handlers: Record<string, () => void>) => {
    chat.room = handlers;
  },
});

export const avatars = () => ({ MemberAvatar: ({ name }: { name?: string | null }) => <span data-avatar={name} /> });

export function ChatQueries({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
