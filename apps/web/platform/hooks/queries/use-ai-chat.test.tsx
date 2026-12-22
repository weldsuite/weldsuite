import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
vi.mock('@/lib/api/public-env', () => ({ apiUrl: (path: string) => `https://api.test${path}` }));

import { encodeToolStepMarker } from '@weldsuite/app-api-client/schemas/weldagent-tool-steps';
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

describe('a reply that uses tools', () => {
  const running = encodeToolStepMarker({ id: 'c1', name: 'list_tasks', state: 'running' });
  const done = encodeToolStepMarker({ id: 'c1', name: 'list_tasks', state: 'done' });

  it('has the tool in the message while it runs, saves it with the answer, and leaves it out of the history', async () => {
    const reply = streamedReply();
    const next = streamedReply();
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(reply.response)
      .mockResolvedValueOnce(next.response);
    vi.stubGlobal('fetch', fetch);
    const onAssistantMessage = vi.fn();

    const { result } = renderHook(() => useWeldAgentChat({ onAssistantMessage }));
    act(() => result.current.sendMessage('My tasks?'));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    reply.write(running);
    await waitFor(() => expect(result.current.messages.at(-1)?.content).toBe(running));
    reply.write(`${done}Two tasks.`);
    reply.end();
    await waitFor(() => expect(result.current.isSending).toBe(false));
    expect(onAssistantMessage).toHaveBeenCalledWith(`${running}${done}Two tasks.`);

    act(() => result.current.sendMessage('Thanks'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const body = JSON.parse(String(fetch.mock.calls[1][1].body)) as { messages: { content: string }[] };
    expect(body.messages.map((m) => m.content)).toEqual(['My tasks?', 'Two tasks.', 'Thanks']);
    next.end();
    await waitFor(() => expect(result.current.isSending).toBe(false));
  });

  it('is an error when the tools ran but no answer came', async () => {
    const reply = streamedReply();
    vi.stubGlobal('fetch', vi.fn(async () => reply.response));
    const { result } = renderHook(() => useWeldAgentChat());
    act(() => result.current.sendMessage('My tasks?'));
    reply.write(`${running}${done}`);
    reply.end();
    await waitFor(() => expect(result.current.error).toBe('generic'));
    expect(turns(result.current.messages)).toEqual([['user', 'My tasks?']]);
  });
});
