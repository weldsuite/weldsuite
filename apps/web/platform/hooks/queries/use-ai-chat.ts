/**
 * WeldAgent chat — client state + streaming send.
 *
 * Holds the in-memory conversation and streams the assistant reply
 * token-by-token from `POST /api/ai/chat/stream` (the server is stateless).
 * The conversation lives in a `ChatStore`: one per hook unless the caller
 * passes its own, which can outlive the component (see `createChatStore`).
 *
 * Streaming can't go through the typed app-api client (it parses JSON), so this
 * does a direct `fetch` with the Clerk token and reads the `text/plain` body
 * incrementally.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/auth';
import { apiUrl } from '@/lib/api/public-env';
import { randomSuffix } from '@/lib/random';
import { replyToPlainText } from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { AiChatContext } from '@weldsuite/app-api-client/schemas/ai';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

/** `credits` → wallet empty (402); `generic` → anything else. */
export type ChatError = 'credits' | 'generic' | null;

interface ChatState {
  messages: ChatMessage[];
  isSending: boolean;
  error: ChatError;
}

/**
 * Where a chat keeps its conversation and the reply streaming in. A store
 * created outside a component outlives it: the reply keeps streaming in while
 * the component is unmounted, and the next mount shows the conversation as it
 * stands (the WeldAgent panel, which remounts when the page moves to another
 * module).
 */
export interface ChatStore {
  getState: () => ChatState;
  update: (change: (state: ChatState) => ChatState) => void;
  subscribe: (listener: () => void) => () => void;
  /** The reply streaming in; aborting it stops the reply. */
  controller: AbortController | null;
}

export function createChatStore(messages: ChatMessage[] = []): ChatStore {
  let state: ChatState = { messages, isSending: false, error: null };
  const listeners = new Set<() => void>();
  return {
    controller: null,
    getState: () => state,
    update: (change) => {
      state = change(state);
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

interface UseWeldAgentChatOptions {
  /** Extra system context (e.g. the entity the user is viewing). */
  system?: string;
  /** Canonical model id override; server defaults to the free copilot model. */
  model?: string;
  /** When set, chat runs as a workspace agent with its tools + instructions. */
  agentId?: string | null;
  /** What the user has open (a spreadsheet), read when a message is sent. */
  context?: AiChatContext;
  /**
   * Messages to seed the conversation with (e.g. history loaded for a saved
   * chat). Applied whenever the array identity changes, so pass a stable
   * (memoized) reference to avoid clobbering an in-progress conversation.
   */
  initialMessages?: ChatMessage[];
  /**
   * Fired when the user sends a message (before streaming). Use to persist the
   * turn. Runs fire-and-forget; a rejection is swallowed so chat keeps working
   * even if saving fails.
   */
  onUserMessage?: (content: string) => void | Promise<void>;
  /**
   * Fired once the assistant reply has fully streamed in. Use to persist it.
   * Runs fire-and-forget (see `onUserMessage`).
   */
  onAssistantMessage?: (content: string) => void | Promise<void>;
  /** Keep the conversation here instead of in the component (see `ChatStore`). */
  store?: ChatStore;
}

/** Whether a reply says or shows something, beyond the tools it used on the way. */
function hasAnswer(content: string): boolean {
  return replyToPlainText(content).trim().length > 0;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `msg_${Date.now()}_${randomSuffix(11)}`;
}

export function useWeldAgentChat({
  system,
  model,
  agentId,
  context,
  initialMessages,
  onUserMessage,
  onAssistantMessage,
  store,
}: UseWeldAgentChatOptions = {}) {
  const { getToken } = useAuth();
  const [ownStore] = useState(() => createChatStore(initialMessages));
  const chat = store ?? ownStore;
  const { messages, isSending, error } = useSyncExternalStore(chat.subscribe, chat.getState);
  const setMessages = useCallback(
    (next: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) =>
      chat.update((s) => ({ ...s, messages: typeof next === 'function' ? next(s.messages) : next })),
    [chat],
  );
  const setError = useCallback((next: ChatError) => chat.update((s) => ({ ...s, error: next })), [chat]);
  const setIsSending = useCallback((next: boolean) => chat.update((s) => ({ ...s, isSending: next })), [chat]);
  // The selection moves while the chat is open: send where the user is now.
  const contextRef = useRef(context);
  contextRef.current = context;

  // Keep the latest persistence callbacks without re-creating streamTurn.
  const onUserMessageRef = useRef(onUserMessage);
  const onAssistantMessageRef = useRef(onAssistantMessage);
  onUserMessageRef.current = onUserMessage;
  onAssistantMessageRef.current = onAssistantMessage;

  // Seed / re-seed when loaded history arrives (e.g. opening a saved chat).
  useEffect(() => {
    if (initialMessages) setMessages(initialMessages);
  }, [initialMessages, setMessages]);

  /** Stream one turn. `history` already includes the triggering user message. */
  const streamTurn = useCallback(
    async (history: ChatMessage[]) => {
      setError(null);
      setIsSending(true);
      const assistantId = newId();
      // Add the assistant bubble up front so it can fill in as tokens arrive.
      setMessages((prev) => [...prev, { id: assistantId, role: 'assistant', content: '' }]);

      const controller = new AbortController();
      chat.controller = controller;

      try {
        const token = await getToken();
        const res = await fetch(apiUrl(`/api/ai/chat/stream`), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            // Streamed questions and visuals go back as readable lines (a visual
            // with its numbers, for follow-ups about it), not raw markers.
            messages: history.map((m) => ({ role: m.role, content: replyToPlainText(m.content, { detail: 'data' }) })),
            system,
            model,
            ...(agentId ? { agentId } : {}),
            ...(contextRef.current ? { context: contextRef.current } : {}),
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          // i18n-ignore: error code, not text
          setError(res.status === 402 ? 'credits' : 'generic');
          // Drop the empty assistant bubble on a failed open.
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let acc = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)),
          );
        }
        acc += decoder.decode();
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)));

        // Empty completion with no error → surface it rather than a blank bubble.
        if (!hasAnswer(acc)) {
          setError('generic'); // i18n-ignore: error code
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        } else {
          // Persist the completed assistant turn (fire-and-forget).
          void Promise.resolve(onAssistantMessageRef.current?.(acc)).catch(() => {});
        }
      } catch (err) {
        // Keep what arrived, but not a bubble that never got to an answer.
        setMessages((prev) => prev.filter((m) => m.id !== assistantId || hasAnswer(m.content)));
        if ((err as { name?: string })?.name !== 'AbortError') setError('generic'); // i18n-ignore: error code
      } finally {
        // After a reset a newer turn may own the store already.
        if (chat.controller === controller) {
          chat.controller = null;
          setIsSending(false);
        }
      }
    },
    [getToken, model, system, agentId, chat, setMessages, setError, setIsSending],
  );

  const sendMessage = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || isSending) return;
      const history = [...messages, { id: newId(), role: 'user' as const, content: text }];
      setMessages(history);
      // Persist the user turn (fire-and-forget) before streaming the reply.
      void Promise.resolve(onUserMessageRef.current?.(text)).catch(() => {});
      void streamTurn(history);
    },
    [isSending, messages, setMessages, streamTurn],
  );

  /** Re-send after an error: the failed assistant bubble was already dropped, so
   *  the conversation still ends with the last user turn. */
  const retry = useCallback(() => {
    if (isSending) return;
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    void streamTurn(messages);
  }, [isSending, messages, streamTurn]);

  const reset = useCallback(() => {
    chat.controller?.abort();
    chat.update(() => ({ messages: [], error: null, isSending: false }));
  }, [chat]);

  /** Interrupt a reply that is still streaming, keeping what arrived so far. */
  const stop = useCallback(() => {
    chat.controller?.abort();
  }, [chat]);

  return { messages, sendMessage, retry, reset, stop, isSending, error };
}
