import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import type { ChatMessage } from '@/hooks/queries/use-weldchat-queries';

const state = vi.hoisted(() => ({ requestComposerFocus: vi.fn(), openThread: vi.fn(), setReplyTo: vi.fn(), setEditingMessage: vi.fn() }));

vi.mock('./chat-context', () => ({ useChatContext: () => state, requestComposerFocus: state.requestComposerFocus }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    usePinMessage: mutation,
    useUnpinMessage: mutation,
    usePinnedMessages: () => ({ data: undefined }),
    useDeleteMessage: mutation,
    useToggleReaction: mutation,
  };
});
vi.mock('../hooks/use-message-quick-actions', () => ({
  useMessageQuickActions: () => ({ isBookmarked: false, toggleBookmark: vi.fn(), markUnread: vi.fn() }),
}));
vi.mock('../hooks/use-message-menu-permissions', () => ({
  useMessageMenuPermissions: () => ({ canReact: false, canReplyInThread: true, canEdit: true, canDelete: false }),
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));
vi.mock('./forward-message-dialog', () => ({ ForwardMessageDialog: () => null }));

import { MessageContextMenu } from './message-context-menu';

async function pick(item: string, parentId: string | null) {
  const message = { id: 'msg_1', content: 'Hello', authorName: 'Ada', authorId: 'u_1', parentId } as unknown as ChatMessage;
  render(
    <I18nProvider>
      <MessageContextMenu message={message} channelId="ch_1">
        <div>Hello</div>
      </MessageContextMenu>
    </I18nProvider>,
  );
  fireEvent.contextMenu(screen.getByText('Hello'));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => vi.clearAllMocks());

describe('the right-click menu, once closed, puts the cursor in', () => {
  it.each([
    ['the message box of the channel after Edit message', 'Edit message', null, null],
    ['the message box of the thread after Reply', 'Reply', 'msg_0', 'msg_0'],
    ['the thread it opened after Reply in thread', 'Reply in thread', null, 'msg_1'],
  ])('%s', async (_name, item, parentId, composer) => {
    await pick(item, parentId);
    await waitFor(() => expect(state.requestComposerFocus).toHaveBeenCalledWith(composer));
  });
});
