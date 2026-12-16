import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

interface TestMessage {
  id: string;
  authorId: string;
  type?: string;
  content: string;
  createdAt: string;
  parentId?: string;
  channelId?: string;
  metadata?: unknown;
}

const mocks = vi.hoisted(() => ({
  messages: [] as unknown[],
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  isFetchingNextPage: false,
  openThread: vi.fn(),
  toastInfo: vi.fn(),
  target: { data: undefined as unknown, isError: false },
  search: '',
}));

vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useMessages: () => ({
    // Channel pages arrive newest-first; the list reverses them.
    data: { pages: [{ data: { messages: [...mocks.messages].reverse() } }] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    fetchNextPage: mocks.fetchNextPage,
    hasNextPage: mocks.hasNextPage,
    isFetchingNextPage: mocks.isFetchingNextPage,
  }),
  useThreadMessages: () => ({ data: undefined, isLoading: false }),
  useChatMessage: (id: string) => (id ? mocks.target : { data: undefined, isError: false }),
  useWorkspaceMembers: () => ({ data: { data: [] } }),
  useChannelMembers: () => ({ data: { data: [] } }),
  useBookmarks: () => ({ data: { data: [] } }),
  useChannel: () => ({ data: { data: { id: 'ch_1', type: 'public' } } }),
  useReadReceipts: () => ({ data: undefined }),
  weldchatKeys: { activeCall: (id: string) => ['active-call', id] },
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()), useAuth: () => ({ userId: 'user_me' }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/lib/i18n', () => ({
  getTranslations: () => ({
    messageList: { loadOlderMessages: 'Load older', messageNotFound: 'Message not found', jumpToLatest: 'Jump to latest' },
    unreadSeparator: 'New messages',
  }),
}));
vi.mock('sonner', () => ({ toast: { info: mocks.toastInfo } }));
vi.mock('./chat-context', () => ({
  useChatContext: () => ({
    filters: { type: 'all', search: mocks.search, from: [], date: undefined },
    openThread: mocks.openThread,
  }),
}));
vi.mock('./channel-empty-state', () => ({ ChannelEmptyState: () => null }));
vi.mock('./message-skeleton', () => ({ MessageSkeleton: () => null }));
vi.mock('./message-item', () => ({
  MessageItem: ({
    message,
    compact,
    replyToMessage,
  }: {
    message: TestMessage;
    compact?: boolean;
    replyToMessage?: unknown;
  }) => (
    <div
      data-testid="item"
      data-message-id={message.id}
      data-compact={String(!!compact)}
      data-reply={String(!!replyToMessage)}
    />
  ),
}));

import { MessageList } from './message-list';

let seq = 0;
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 5, 10, minutes)).toISOString();
function msg(over: Partial<TestMessage> & { id: string }): TestMessage {
  seq += 1;
  return { authorId: 'u1', content: `m${seq}`, createdAt: at(0), ...over };
}
const item = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  mocks.messages = [];
  mocks.hasNextPage = false;
  mocks.isFetchingNextPage = false;
  mocks.fetchNextPage.mockReset();
  mocks.openThread.mockReset();
  mocks.toastInfo.mockReset();
  mocks.target = { data: undefined, isError: false };
  mocks.search = '';
  (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mockClear();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('MessageList grouping', () => {
  it('groups same-author messages on the same day, as the mobile apps do, however far apart', () => {
    mocks.messages = [
      msg({ id: 'a', createdAt: at(0) }),
      msg({ id: 'b', createdAt: at(4) }),
      msg({ id: 'c', createdAt: at(90) }),
      msg({ id: 'd', createdAt: at(24 * 60) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('a').dataset.compact).toBe('false');
    expect(item('b').dataset.compact).toBe('true');
    expect(item('c').dataset.compact).toBe('true');
    expect(item('d').dataset.compact).toBe('false'); // the next day
  });

  it('keeps the header (not compact) on a grouped message that quotes another, so the quote shows', () => {
    mocks.messages = [
      msg({ id: 'a', createdAt: at(0) }),
      msg({
        id: 'b',
        createdAt: at(1),
        metadata: { replyTo: { authorName: 'Zed', content: 'quoted' } },
      }),
      msg({ id: 'c', createdAt: at(2) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('b').dataset.compact).toBe('false');
    expect(item('b').dataset.reply).toBe('true');
    expect(item('c').dataset.compact).toBe('true');
  });

  it('does not group after a system notice, but a spoofed one is just a message', () => {
    mocks.messages = [
      msg({ id: 'a', createdAt: at(0) }),
      msg({ id: 'sys', type: 'system', content: '[system] renamed the channel', createdAt: at(1) }),
      msg({ id: 'b', createdAt: at(2) }),
      msg({ id: 'fake', content: '[system:x] was removed by an admin', createdAt: at(3) }),
      msg({ id: 'c', createdAt: at(4) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('b').dataset.compact).toBe('false'); // follows a system notice
    expect(item('fake').dataset.compact).toBe('true'); // a normal message from the same author
    expect(item('c').dataset.compact).toBe('true');
  });

  it('keeps a pin notice out of a run: the message after it starts a new one', () => {
    mocks.messages = [
      msg({ id: 'a', createdAt: at(0) }),
      msg({ id: 'pin', type: 'system', content: '[system:msg_a1] pinned a message', createdAt: at(1) }),
      msg({ id: 'b', createdAt: at(2) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('pin').dataset.compact).toBe('false');
    expect(item('b').dataset.compact).toBe('false');
  });
});

describe('MessageList "New messages" line', () => {
  const line = () => document.querySelector('[data-chat-divider="unread"]');

  it('sits above the first message from someone else since the last read, which keeps its header', () => {
    mocks.messages = [
      msg({ id: 'read', createdAt: at(0) }),
      msg({ id: 'mine', authorId: 'user_me', createdAt: at(2) }),
      msg({ id: 'new1', createdAt: at(3) }),
      msg({ id: 'new2', createdAt: at(4) }),
    ];
    render(<MessageList channelId="ch_1" unreadMarker={{ channelId: 'ch_1', since: at(1), until: at(5) }} />);
    expect(line()?.textContent).toBe('New messages');
    expect(line()?.nextElementSibling).toBe(item('new1'));
    expect(item('new1').dataset.compact).toBe('false');
    expect(item('new2').dataset.compact).toBe('true');
  });

  it('is not drawn without a marker or when nothing was unread', () => {
    mocks.messages = [msg({ id: 'a', createdAt: at(0) })];
    const { unmount } = render(<MessageList channelId="ch_1" />);
    expect(line()).toBeNull();
    unmount();
    render(<MessageList channelId="ch_1" unreadMarker={{ channelId: 'ch_1', since: at(1), until: at(5) }} />);
    expect(line()).toBeNull();
  });
});

describe('MessageList message deep link', () => {
  it('scrolls to and highlights a message that is already loaded', () => {
    mocks.messages = [msg({ id: 'm1', createdAt: at(0) }), msg({ id: 'm2', createdAt: at(30) }), msg({ id: 'm3', createdAt: at(60) })];
    mocks.target = { data: { data: { id: 'm2', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="m2" />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(item('m2').classList.contains('pinned-highlight')).toBe(true);
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
    expect(mocks.openThread).not.toHaveBeenCalled();
  });

  it('waits for the target message to resolve before acting', () => {
    mocks.messages = [msg({ id: 'm1' })];
    render(<MessageList channelId="ch_1" targetMessageId="m1" />);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('loads older pages while the target is missing', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.hasNextPage = true;
    mocks.target = { data: { data: { id: 'old', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="old" />);
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('says so when the message is not there and nothing older is left', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.target = { data: { data: { id: 'gone', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="gone" />);
    expect(mocks.toastInfo).toHaveBeenCalledWith('Message not found');
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
  });

  it('does not page through history for a message that no longer exists', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.hasNextPage = true;
    mocks.target = { data: undefined, isError: true };
    render(<MessageList channelId="ch_1" targetMessageId="deleted" />);
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith('Message not found');
  });

  it('treats a message from another channel as not found', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.hasNextPage = true;
    mocks.target = { data: { data: { id: 'x', channelId: 'ch_other' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="x" />);
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith('Message not found');
  });

  it('opens the thread for a reply and anchors on its parent message', () => {
    mocks.messages = [msg({ id: 'parent', createdAt: at(0) })];
    mocks.target = { data: { data: { id: 'reply', parentId: 'parent', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="reply" />);
    expect(mocks.openThread).toHaveBeenCalledWith('parent');
    expect(item('parent').classList.contains('pinned-highlight')).toBe(true);
  });

  it('ignores the link inside a thread pane', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.target = { data: { data: { id: 'm1', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" parentId="thread_1" targetMessageId="m1" />);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe('MessageList deep link lifecycle', () => {
  function listScroller() {
    return document.querySelector('[data-testid="chat-message-list"]')?.parentElement as HTMLElement;
  }

  /** Gives the scroll container a measurable size (jsdom has no layout). */
  function measure(el: HTMLElement) {
    let top = 0;
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
  }

  it('reports the link as handled once it has jumped, and again when not found', () => {
    const onTargetHandled = vi.fn();
    mocks.messages = [msg({ id: 'm1' })];
    mocks.target = { data: { data: { id: 'm1', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="m1" onTargetHandled={onTargetHandled} />);
    expect(onTargetHandled).toHaveBeenCalledTimes(1);

    document.body.innerHTML = '';
    const missing = vi.fn();
    mocks.target = { data: { data: { id: 'gone', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="gone" onTargetHandled={missing} />);
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it('does not report anything while the target is still loading or older pages are being fetched', () => {
    const onTargetHandled = vi.fn();
    mocks.messages = [msg({ id: 'm1' })];
    mocks.hasNextPage = true;
    mocks.target = { data: { data: { id: 'old', channelId: 'ch_1' } }, isError: false };
    render(<MessageList channelId="ch_1" targetMessageId="old" onTargetHandled={onTargetHandled} />);
    expect(onTargetHandled).not.toHaveBeenCalled();
  });

  it('jumps again when the same link is opened again after it was cleared', () => {
    mocks.messages = [msg({ id: 'm1' }), msg({ id: 'm2', createdAt: at(30) })];
    mocks.target = { data: { data: { id: 'm2', channelId: 'ch_1' } }, isError: false };
    const { rerender } = render(<MessageList channelId="ch_1" targetMessageId="m2" />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);

    rerender(<MessageList channelId="ch_1" targetMessageId={undefined} />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);

    rerender(<MessageList channelId="ch_1" targetMessageId="m2" />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('keeps the jumped-to position while the jump settles, even if the scroll lands near the bottom', () => {
    mocks.messages = [msg({ id: 'm1' }), msg({ id: 'm2', createdAt: at(30) })];
    const { rerender } = render(<MessageList channelId="ch_1" />);
    const scroller = listScroller();
    measure(scroller);
    scroller.scrollTop = 300;

    mocks.target = { data: { data: { id: 'm1', channelId: 'ch_1' } }, isError: false };
    rerender(<MessageList channelId="ch_1" targetMessageId="m1" />);

    // The smooth scroll passes the bottom 150px band…
    scroller.scrollTop = 900;
    fireEvent.scroll(scroller);
    // …and a new message arrives (new array identity) in that window.
    mocks.messages = [...mocks.messages, msg({ id: 'm3', createdAt: at(40) })];
    rerender(<MessageList channelId="ch_1" targetMessageId="m1" />);

    expect(scroller.scrollTop).toBe(900); // not snapped to the bottom (1000)
  });

  it('forgets the jump state when the channel changes under the mounted list', () => {
    mocks.messages = [msg({ id: 'm1' })];
    mocks.target = { data: { data: { id: 'm1', channelId: 'ch_1' } }, isError: false };
    const { rerender } = render(<MessageList channelId="ch_1" targetMessageId="m1" />);
    const scroller = listScroller();
    measure(scroller);

    rerender(<MessageList channelId="ch_2" />);
    scroller.scrollTop = 0;
    mocks.messages = [...mocks.messages, msg({ id: 'm9', createdAt: at(50) })];
    rerender(<MessageList channelId="ch_2" />);

    expect(scroller.scrollTop).toBe(1000); // pinned to the bottom again
  });
});

describe('MessageList follows your own message', () => {
  /** A list scrolled `fromBottom` px up from the bottom of 5000px of messages in a 500px view. */
  function scrolledUp(fromBottom: number) {
    mocks.messages = [msg({ id: 'm1' }), msg({ id: 'm2', createdAt: at(30) })];
    const view = render(<MessageList channelId="ch_1" />);
    const scroller = document.querySelector('[data-testid="chat-message-list"]')?.parentElement as HTMLElement;
    let top = 0;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 5000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    scroller.scrollTop = 4500 - fromBottom;
    fireEvent.scroll(scroller);
    const add = (over: Partial<TestMessage> & { id: string }) => {
      mocks.messages = [...mocks.messages, msg({ createdAt: at(40), ...over })];
      view.rerender(<MessageList channelId="ch_1" />);
    };
    return { scroller, add };
  }

  it('goes to the bottom when you send from a little way up', () => {
    const { scroller, add } = scrolledUp(600);
    add({ id: 'mine', authorId: 'user_me' });
    expect(scroller.scrollTop).toBe(5000);
  });

  it('stays put when you send from far up', () => {
    const { scroller, add } = scrolledUp(3000);
    add({ id: 'mine', authorId: 'user_me' });
    expect(scroller.scrollTop).toBe(1500);
  });

  it('offers a jump to the latest messages while you are scrolled up', () => {
    const { scroller } = scrolledUp(600);
    const jump = document.querySelector('[aria-label="Jump to latest"]') as HTMLElement;
    fireEvent.click(jump);
    expect(scroller.scrollTop).toBe(5000);
    expect(document.querySelector('[aria-label="Jump to latest"]')).toBeNull();
  });

  it('hides the jump button near the bottom', () => {
    scrolledUp(100);
    expect(document.querySelector('[aria-label="Jump to latest"]')).toBeNull();
  });

  it("stays put for someone else's message", () => {
    const { scroller, add } = scrolledUp(600);
    add({ id: 'theirs' });
    expect(scroller.scrollTop).toBe(3900);
  });
});

describe('MessageList call history', () => {
  it("folds a call's ended notice into its started notice", () => {
    mocks.messages = [
      msg({ id: 'start', type: 'system', content: 'Gert started a voice call', createdAt: at(0) }),
      msg({ id: 'end', type: 'system', content: 'Call ended — 4m 12s', createdAt: at(4) }),
      msg({ id: 'after', createdAt: at(5) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('start')).not.toBeNull();
    expect(item('end')).toBeNull();
    expect(item('after')).not.toBeNull();
  });

  it('shows the call row when a search matches only its ended notice', () => {
    mocks.search = 'missed';
    mocks.messages = [
      msg({ id: 'start', type: 'system', content: 'Gert started a voice call', createdAt: at(0) }),
      msg({ id: 'end', type: 'system', content: 'Missed call', createdAt: at(1) }),
    ];
    render(<MessageList channelId="ch_1" />);
    expect(item('start')).not.toBeNull();
    expect(item('end')).toBeNull();
  });
});
