import type { ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handlers = { onMessageCreated: (message: Record<string, unknown>) => void };

const state = vi.hoisted(() => ({
  handlers: undefined as unknown,
  showOsNotification: vi.fn(),
  channelId: 'ch_1',
  channel: undefined as Record<string, unknown> | undefined,
  members: [] as Array<Record<string, string>>,
  openPanel: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: { weldchat: { dm: { channelNotFound: 'Not found', invitationPending: 'Not accepted yet' } } } }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ channelId: state.channelId }) }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'me' }) }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: state.openPanel, closeAll: vi.fn() }) }));
vi.mock('@/components/entity-sheet/use-entity-sheet', () => ({ useEntitySheet: () => ({ isOpen: false, close: vi.fn() }) }));
vi.mock('../lib/message-search', () => ({
  useMessageDeepLink: () => ({ targetMessageId: undefined, clearTarget: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: state.channel && { data: state.channel }, isLoading: !state.channel, error: null }),
  useWorkspaceMembers: () => ({ data: { data: state.members } }),
  isChannelGoneError: () => false,
  useMarkChannelAsRead: () => ({ mutate: vi.fn() }),
  weldchatKeys: { channels: () => ['channels'], dms: () => ['dms'], channelDetail: (id: string) => ['channels', id] },
  mergeMessageIntoCache: vi.fn(),
  updateMessageInCache: vi.fn(),
  removeMessageFromCache: vi.fn(),
}));
vi.mock('@/hooks/queries/use-notifications-queries', () => ({ notificationKeys: { preferences: () => ['prefs'] } }));
vi.mock('@/lib/desktop-notifications', () => ({
  isDesktopChannelEnabled: () => true,
  showOsNotification: state.showOsNotification,
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('@/hooks/weldchat/use-weldchat-room', () => ({ useWeldChatRoom: () => ({ client: null }) }));
vi.mock('@/hooks/weldchat/use-weldchat-messages-realtime', () => ({
  useWeldChatMessagesRealtime: (_client: unknown, _channelId: string, handlers: unknown) => {
    state.handlers = handlers;
  },
}));
vi.mock('@/hooks/weldchat/use-weldchat-realtime', () => ({ useWeldChatRealtime: () => {} }));
vi.mock('@/hooks/weldchat/use-weldchat-presence', () => ({ useWeldChatPresence: () => {} }));
vi.mock('@/hooks/weldchat/use-mark-read-on-open', () => ({ useMarkReadOnOpen: () => null }));
vi.mock('@/contexts/weldchat-call-context', () => ({
  useWeldChatCall: () => ({ status: 'idle', channelId: null, isFullscreen: false, isPiP: false }),
}));
vi.mock('../components/chat-context', () => ({ useChatContext: () => ({ setActiveChannelId: vi.fn() }) }));
vi.mock('../components/channel-header', () => ({
  ChannelHeader: ({ channel, onOpenMemberPanel }: { channel: { id: string }; onOpenMemberPanel: () => void }) => (
    <button type="button" onClick={onOpenMemberPanel}>{`header ${channel.id}`}</button>
  ),
}));
vi.mock('../components/pinned-messages-bar', () => ({ PinnedMessagesBar: () => null }));
vi.mock('../components/message-list', () => ({ MessageList: ({ oneOnOne }: { oneOnOne: boolean }) => <div>{oneOnOne ? 'one on one' : 'many'}</div> }));
vi.mock('../components/message-input', () => ({ MessageInput: () => null }));
vi.mock('../components/archived-channel-notice', () => ({ ArchivedChannelNotice: () => null }));
vi.mock('../components/chat-page-skeleton', () => ({ ChatPageSkeleton: () => <div>loading</div> }));
vi.mock('../components/chat-drop-zone', () => ({
  ChatDropZone: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import ChannelPage from './page';

/** The page open on a channel whose cached roster has these settings for the user. */
function receiveMessage(settings?: { isMuted: boolean; notificationPreference: string }) {
  const queryClient = new QueryClient();
  if (settings) {
    queryClient.setQueryData(['channels', 'ch_1'], { data: { members: [{ userId: 'me', ...settings }] } });
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ChannelPage />
    </QueryClientProvider>,
  );
  act(() => (state.handlers as Handlers).onMessageCreated({ id: 'm_1', authorName: 'Zed', content: 'hello' }));
}

const dmWith = (...people: string[]) => ({
  id: 'ch_dm',
  type: 'dm',
  members: ['me', ...people].map((userId) => ({ userId, name: userId })),
});

function show(queryClient = new QueryClient()) {
  const page = () => (
    <QueryClientProvider client={queryClient}>
      <ChannelPage />
    </QueryClientProvider>
  );
  const view = render(page());
  return () => view.rerender(page());
}

beforeEach(() => {
  state.showOsNotification.mockClear();
  state.openPanel.mockClear();
  state.channelId = 'ch_1';
  state.channel = { id: 'ch_1', name: 'general', type: 'public' };
  state.members = [];
});

describe('ChannelPage conversations', () => {
  it("shows a DM itself, and opens the other person's panel from its header", () => {
    state.channel = dmWith('zed');
    show();
    expect(screen.getByText('one on one')).toBeTruthy();
    act(() => screen.getByText('header ch_dm').click());
    expect(state.openPanel).toHaveBeenCalledWith({ type: 'team-member', id: 'zed' });
  });

  it('shows a DM with several people as a group', () => {
    state.channel = dmWith('zed', 'ann');
    show();
    expect(screen.getByText('many')).toBeTruthy();
  });

  it('goes from a channel to a DM without the loading page, from the row the list has', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['dms'], { data: [{ id: 'ch_dm', type: 'dm', otherMembers: [{ userId: 'zed' }] }] });
    const rerender = show(queryClient);
    expect(screen.getByText('header ch_1')).toBeTruthy();
    state.channelId = 'ch_dm';
    state.channel = undefined;
    rerender();
    expect(screen.getByText('header ch_dm')).toBeTruthy();
    expect(screen.queryByText('loading')).toBeNull();
  });

  it("doesn't open a DM with someone who hasn't accepted their invitation", () => {
    state.channel = dmWith('zed');
    state.members = [{ userId: 'zed', status: 'PENDING' }];
    show();
    expect(screen.getByText('Not accepted yet')).toBeTruthy();
    expect(screen.queryByText('header ch_dm')).toBeNull();
  });
});

describe('ChannelPage alerts', () => {
  it('alerts for a new message at the default level', () => {
    receiveMessage({ isMuted: false, notificationPreference: 'all' });
    expect(state.showOsNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Zed', body: 'hello' }));
  });

  it('alerts while the roster is not loaded yet', () => {
    receiveMessage();
    expect(state.showOsNotification).toHaveBeenCalledTimes(1);
  });

  it('leaves the alert for a direct message to its own notification', () => {
    state.channel = dmWith('zed');
    receiveMessage();
    expect(state.showOsNotification).not.toHaveBeenCalled();
  });

  it('stays quiet in a muted channel', () => {
    receiveMessage({ isMuted: true, notificationPreference: 'all' });
    expect(state.showOsNotification).not.toHaveBeenCalled();
  });

  it('stays quiet when the channel notifies on nothing', () => {
    receiveMessage({ isMuted: false, notificationPreference: 'none' });
    expect(state.showOsNotification).not.toHaveBeenCalled();
  });
});
