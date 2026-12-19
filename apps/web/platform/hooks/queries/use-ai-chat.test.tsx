import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
vi.mock('@/lib/api/public-env', () => ({ apiUrl: (path: string) => `https://api.test${path}` }));

import { createChatStore, useWeldAgentChat } from './use-ai-chat';

/** A reply body the test writes into, a piece at a time. */
function streamedReply() {
  const encoder = new TextEncoder();
  let write!: (text: string) => void;
  let end!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      write = (text) => controller.enqueue(encoder.encode(text));
      end = () => controller.close();
    },
  });
  return { response: new Response(body, { status: 200 }), write, end };
}

const turns = (messages: { role: string; content: string }[]) => messages.map((m) => [m.role, m.content]);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a chat kept in a store outside the component', () => {
  it('keeps the conversation, and the reply streaming in, when the component remounts', async () => {
    const reply = streamedReply();
    const fetch = vi.fn(async () => reply.response);
    vi.stubGlobal('fetch', fetch);
    const store = createChatStore();

    const first = renderHook(() => useWeldAgentChat({ store }));
    act(() => first.result.current.sendMessage('Hi'));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    reply.write('Hel');
    await waitFor(() => expect(first.result.current.messages.at(-1)?.content).toBe('Hel'));

    // The WeldAgent panel unmounts when the page moves to another module.
    first.unmount();
    reply.write('lo');
    reply.end();
    await waitFor(() => expect(store.getState().isSending).toBe(false));

    const second = renderHook(() => useWeldAgentChat({ store }));
    expect(turns(second.result.current.messages)).toEqual([
      ['user', 'Hi'],
      ['assistant', 'Hello'],
    ]);
    expect(second.result.current.isSending).toBe(false);
  });

  it('gives a component without a store a conversation of its own', async () => {
    const reply = streamedReply();
    vi.stubGlobal('fetch', vi.fn(async () => reply.response));

    const first = renderHook(() => useWeldAgentChat());
    act(() => first.result.current.sendMessage('Hi'));
    reply.end();
    await waitFor(() => expect(first.result.current.isSending).toBe(false));

    const second = renderHook(() => useWeldAgentChat());
    expect(second.result.current.messages).toEqual([]);
  });
});
