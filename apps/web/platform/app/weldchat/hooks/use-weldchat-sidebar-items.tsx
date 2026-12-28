import type * as React from 'react';
import { AtSign, BarChart3, Bookmark, BookUser, MessagesSquare, SquarePen } from 'lucide-react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useChannels, useDmChannels } from '@/hooks/queries/use-weldchat-queries';
import { useChatActivityUnread, useChatDrafts } from '@/hooks/queries/use-weldchat-extras-queries';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { useUser } from '@/lib/auth';
import { findDmChannelIdForUser } from '../lib/dm-links';
import { parseWeldChatPath, showsConversationList } from '../lib/route-segments';
import { countUnreadConversations, type DmConversation } from '../lib/conversation-list';
import { useConversations } from './use-conversations';
import { useLastConversationHref } from './use-last-weldchat-page';
import { useIsMobile } from '@/hooks/use-mobile';

const EMPTY_SIDEBAR: { menuGroups: MenuGroupProps[]; dialogs: React.ReactNode } = {
  menuGroups: [],
  dialogs: null,
};

const toBadge = (count: number): string | undefined => (count > 0 ? String(count) : undefined);

/**
 * WeldChat's sidebar: its places, like WeldMail's mailboxes. The channels,
 * DMs, groups and record chats themselves are in the conversation list beside
 * the chat (`components/conversation-list.tsx`), where "Chats" leads.
 */
export function useWeldchatSidebarItems(isActive: boolean): {
  menuGroups: MenuGroupProps[];
  dialogs: React.ReactNode;
} {
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const { user } = useUser();

  // The hook is mounted in every module. Only talk to chat-api when the
  // workspace has WeldChat: an app a partner licence leaves out answers 403.
  const chatInstalled = useIsAppInstalled('weldchat');
  const chatEnabled = isActive || chatInstalled;
  // Keeps the channel list warm for the conversation list and the palette.
  useChannels(chatEnabled);
  const { data: dmsData } = useDmChannels(chatEnabled);
  const { data: activityUnreadData } = useChatActivityUnread(chatEnabled);
  const { data: draftsData } = useChatDrafts(chatEnabled);
  const { entries } = useConversations(isActive && chatEnabled);
  const chatsHref = useLastConversationHref(entries[0]?.href);
  // A phone shows the list on its own at `/weldchat`; a wider screen shows it
  // beside a conversation, so Chats opens one.
  const isPhone = useIsMobile();

  if (!isActive) return EMPTY_SIDEBAR;

  const unreadActivityCount: number = activityUnreadData?.data?.count ?? 0;
  const unreadConversations = countUnreadConversations(entries);

  // The draft of the conversation being typed in is not a left-behind draft
  // yet (the autosave makes one within seconds), so it isn't counted.
  const location = parseWeldChatPath(pathname);
  let openChannelId: string | null = location.channelId || null;
  if (location.isDmPage && !location.isGroupDm) {
    const dms = (dmsData?.data ?? []) as DmConversation[];
    openChannelId = findDmChannelIdForUser(dms, location.channelId, user?.id);
  }
  const drafts = draftsData?.data ?? [];
  const draftCount = drafts.filter((d) => !openChannelId || d?.channelId !== openChannelId).length;

  return {
    menuGroups: [
      {
        group: '',
        groupKey: 'weldchat:top-nav',
        hideLabel: true,
        items: [
          {
            title: t.weldchat.conversationList.chats,
            href: isPhone ? '/weldchat' : chatsHref,
            icon: MessagesSquare,
            // Every conversation page belongs to Chats, not only `/weldchat`.
            isActive: showsConversationList(pathname),
            bold: unreadConversations > 0,
            badge: toBadge(unreadConversations),
          },
          {
            title: t.weldchat.activity,
            href: '/weldchat/activity',
            icon: AtSign,
            bold: unreadActivityCount > 0,
            badge: toBadge(unreadActivityCount),
          },
          {
            title: t.sweep.weldchat.sidebar.savedItems,
            href: '/weldchat/bookmarks',
            icon: Bookmark,
          },
          {
            title: t.weldchat.drafts,
            href: '/weldchat/drafts',
            icon: SquarePen,
            bold: draftCount > 0,
            badge: toBadge(draftCount),
          },
          {
            title: t.weldchat.directories,
            href: '/weldchat/directories',
            icon: BookUser,
          },
          {
            title: t.navigation.moduleSidebar.weldchat.analytics,
            href: '/weldchat/analytics',
            icon: BarChart3,
            permission: 'weldchat:analytics:read',
          },
        ],
      },
    ],
    dialogs: null,
  };
}
