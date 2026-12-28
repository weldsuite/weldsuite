import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';

const state = vi.hoisted(() => ({
  bookmarks: [] as Array<{ id: string; messageId: string }>,
  bookmark: vi.fn(),
  unbookmark: vi.fn(),
  markUnread: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: state.success, error: state.error } }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useBookmarks: () => ({ data: { data: state.bookmarks } }),
  useBookmarkMessage: () => ({ mutateAsync: state.bookmark }),
  useDeleteBookmark: () => ({ mutateAsync: state.unbookmark }),
  useMarkChannelUnread: () => ({ mutateAsync: state.markUnread }),
}));

import { useMessageQuickActions } from './use-message-quick-actions';

const actions = () => renderHook(() => useMessageQuickActions('msg_1', 'ch_1'), { wrapper: I18nProvider }).result.current;

beforeEach(() => {
  vi.clearAllMocks();
  state.bookmarks = [];
});

describe('useMessageQuickActions', () => {
  it('says so when a message cannot be saved', async () => {
    state.bookmark.mockRejectedValue(new Error('offline'));
    const { isBookmarked, toggleBookmark } = actions();
    expect(isBookmarked).toBe(false);
    toggleBookmark();
    expect(state.bookmark).toHaveBeenCalledWith({ messageId: 'msg_1', channelId: 'ch_1' });
    await waitFor(() => expect(state.error).toHaveBeenCalledWith("Couldn't save the message"));
  });

  it('says so when a saved message cannot be removed', async () => {
    state.bookmarks = [{ id: 'bm_1', messageId: 'msg_1' }];
    state.unbookmark.mockRejectedValue(new Error('offline'));
    const { isBookmarked, toggleBookmark } = actions();
    expect(isBookmarked).toBe(true);
    toggleBookmark();
    expect(state.unbookmark).toHaveBeenCalledWith('bm_1');
    await waitFor(() => expect(state.error).toHaveBeenCalledWith("Couldn't remove the saved message"));
  });

  it('says a chat is unread only once it is', async () => {
    state.markUnread.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'));
    const { markUnread } = actions();
    markUnread();
    expect(state.success).not.toHaveBeenCalled();
    await waitFor(() => expect(state.success).toHaveBeenCalledTimes(1));
    markUnread();
    await waitFor(() => expect(state.error).toHaveBeenCalledWith("Couldn't mark it as unread"));
    expect(state.success).toHaveBeenCalledTimes(1);
  });
});
