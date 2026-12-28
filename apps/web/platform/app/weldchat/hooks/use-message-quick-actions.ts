import { toast } from 'sonner';
import {
  useBookmarkMessage,
  useBookmarks,
  useDeleteBookmark,
  useMarkChannelUnread,
} from '@/hooks/queries/use-weldchat-queries';
import { useI18n } from '@/lib/i18n/provider';

/**
 * Saving a message and marking it unread, for its hover bar and its
 * right-click menu. Both can unmount while the request runs, so what the user
 * is told comes from the returned promise, not from mutate callbacks.
 */
export function useMessageQuickActions(messageId: string, channelId: string) {
  const { t } = useI18n();
  const { data: bookmarksData } = useBookmarks();
  const { mutateAsync: bookmarkMessage } = useBookmarkMessage();
  const { mutateAsync: deleteBookmark } = useDeleteBookmark();
  const { mutateAsync: markChannelUnread } = useMarkChannelUnread();
  const bookmark = (bookmarksData?.data ?? []).find((bk) => bk.messageId === messageId);

  const toggleBookmark = () => {
    if (bookmark) {
      deleteBookmark(bookmark.id).catch(() => toast.error(t.sweep.weldchat.messageMenus.unbookmarkFailed));
    } else {
      bookmarkMessage({ messageId, channelId }).catch(() => toast.error(t.sweep.weldchat.messageMenus.bookmarkFailed));
    }
  };

  const markUnread = () => {
    markChannelUnread({ channelId, beforeMessageId: messageId }).then(
      () => toast.success(t.weldchat.messageContextMenu.markedAsUnread),
      () => toast.error(t.sweep.weldchat.messageMenus.markUnreadFailed),
    );
  };

  return { isBookmarked: !!bookmark, toggleBookmark, markUnread };
}
