import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';
import type { WeldAgentMessage } from '@/hooks/queries/use-weldagent-queries';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  messages: [] as unknown[],
  interval: undefined as number | false | undefined,
}));

vi.mock('@/hooks/queries/use-weldagent-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-weldagent-queries')>()),
  useCompleteConversationTurn: () => ({ mutateAsync: mocks.complete, isPending: false }),
  useLoadOlderMessages: () => vi.fn(),
  useWeldAgentConversationMessages: (_id: string, _limit: number, opts: { refetchInterval?: number | false }) => {
    mocks.interval = opts.refetchInterval;
    return { data: mocks.messages, isLoading: false };
  },
}));
vi.mock('@/hooks/queries/use-agent-parity-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-agent-parity-queries')>()),
  useAgentApprovals: () => ({ data: [] }),
  useDecidedApprovals: () => ({ data: [] }),
}));
vi.mock('@/hooks/queries/use-global-search-queries', () => ({
  useGlobalSearch: () => ({ data: { data: [] }, isFetching: false }),
}));
vi.mock('./approval-bar', () => ({ ApprovalBar: () => null }));
vi.mock('@/components/weldagent/chat/chat-message', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/weldagent/chat/chat-message')>()),
  AssistantMessage: ({ content }: { content: string }) => <p>{content}</p>,
  UserMessage: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  TypingIndicator: () => <output>typing</output>,
}));

import { AgentChat } from './agent-chat';

const failed = en.common.agents.detail.chat.sendFailed;

const message = (id: string, role: 'user' | 'assistant', content: string, ago = 1_000): WeldAgentMessage => ({
  id, conversationId: 'conv_1', role, content, createdAt: new Date(Date.now() - ago).toISOString(),
});

function chat(conversationId = 'conv_1') {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AgentChat agentId="agt_1" agentName="Ada" needsSetup={false} conversationId={conversationId} onOpenRoutines={vi.fn()} />
    </QueryClientProvider>
  );
}

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');

function send(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: 'Enter' });
}

beforeAll(() => {
  // jsdom has no layout.
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});

beforeEach(() => {
  mocks.complete.mockReset();
  mocks.messages = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AgentChat: a message that could not be sent', () => {
  it('comes back in the field, in front of what was typed since', async () => {
    let reject: (error: unknown) => void = () => {};
    mocks.complete.mockImplementation(() => new Promise((_, rej) => (reject = rej)));
    render(chat());
    send('a long request');
    expect(field().value).toBe('');
    fireEvent.change(field(), { target: { value: 'next' } });

    await act(async () => reject('offline'));

    expect(field().value).toBe('a long request\nnext');
    expect(screen.getByText(failed)).toBeTruthy();
  });

  it('waits in its own chat when that was left meanwhile', async () => {
    let reject: (error: unknown) => void = () => {};
    mocks.complete.mockImplementation(() => new Promise((_, rej) => (reject = rej)));
    const first = render(chat());
    send('a long request');
    first.unmount();
    await act(async () => reject('offline'));

    const other = render(chat('conv_2'));
    expect(field().value).toBe('');
    other.unmount();

    render(chat());
    expect(field().value).toBe('a long request');
    expect(screen.getByText(failed)).toBeTruthy();
  });
});

describe('AgentChat: a message that is not sent yet', () => {
  it('is still there after looking at another agent', () => {
    const first = render(chat('conv_draft'));
    fireEvent.change(field(), { target: { value: 'half a que' } });
    first.unmount();

    const other = render(chat('conv_other'));
    expect(field().value).toBe('');
    other.unmount();

    render(chat('conv_draft'));
    expect(field().value).toBe('half a que');
    expect(screen.queryByText(failed)).toBeNull();
  });
});

describe('AgentChat: a chat that cannot be opened', () => {
  it('says so, with a way to try again', () => {
    const retry = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentChat
          agentId="agt_1"
          agentName="Ada"
          needsSetup={false}
          conversationId={null}
          openFailed
          onRetryOpen={retry}
          onOpenRoutines={vi.fn()}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe('AgentChat: opened while the agent is still answering', () => {
  it('keeps waiting for the reply, and stops when it is there', () => {
    mocks.messages = [message('u1', 'user', 'How many tickets?')];
    const view = render(chat());
    expect(screen.getByText('typing')).toBeTruthy();
    expect(mocks.interval).toBe(1500);

    mocks.messages = [message('u1', 'user', 'How many tickets?'), message('a1', 'assistant', 'Twelve', 0)];
    view.rerender(chat());
    expect(screen.getByText('Twelve')).toBeTruthy();
    expect(screen.queryByText('typing')).toBeNull();
    expect(mocks.interval).toBe(false);
  });

  it('gives up when the turn is out of time, and does not start again', () => {
    vi.useFakeTimers();
    mocks.messages = [message('u1', 'user', 'How many tickets?', 9 * 60_000)];
    render(chat());
    expect(mocks.interval).toBe(1500);
    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.getByText(en.common.agents.detail.chat.replyTimedOut)).toBeTruthy();
    expect(mocks.interval).toBe(false);
  });

  it('does not wait for an old message that never got a reply', () => {
    mocks.messages = [message('u1', 'user', 'How many tickets?', 11 * 60_000)];
    render(chat());
    expect(screen.queryByText('typing')).toBeNull();
    expect(mocks.interval).toBe(false);
  });
});
