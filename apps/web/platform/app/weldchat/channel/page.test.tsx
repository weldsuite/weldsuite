import type { ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handlers = { onMessageCreated: (message: Record<string, unknown>) => void };

const state = vi.hoisted(() => ({
  handlers: undefined as unknown,
  showOsNotification: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: { weldchat: { dm: { channelNotFound: 'Not found' } } } }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ channelId: 'ch_1' }) }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'me' }) }));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => null }));
vi.mock('../lib/message-search', () => ({
  useMessageDeepLink: () => ({ targetMessageId: undefined, clearTarget: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: { data: { id: 'ch_1', name: 'general', type: 'public' } }, isLoading: false, error: null }),
  isChannelGoneError: () => false,
  useMarkChannelAsRead: () => ({ mutate: vi.fn() }),
  weldchatKeys: { channels: () => ['channels'], channelDetail: (id: string) => ['channels', id] },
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
vi.mock('../components/channel-header', () => ({ ChannelHeader: () => null }));
vi.mock('../components/pinned-messages-bar', () => ({ PinnedMessagesBar: () => null }));
vi.mock('../components/message-list', () => ({ MessageList: () => null }));
vi.mock('../components/message-input', () => ({ MessageInput: () => null }));
vi.mock('../components/archived-channel-notice', () => ({ ArchivedChannelNotice: () => null }));
vi.mock('../components/chat-page-skeleton', () => ({ ChatPageSkeleton: () => null }));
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

beforeEach(() => state.showOsNotification.mockClear());

describe('ChannelPage alerts', () => {
  it('alerts for a new message at the default level', () => {
    receiveMessage({ isMuted: false, notificationPreference: 'all' });
    expect(state.showOsNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Zed', body: 'hello' }));
  });

  it('alerts while the roster is not loaded yet', () => {
    receiveMessage();
    expect(state.showOsNotification).toHaveBeenCalledTimes(1);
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
