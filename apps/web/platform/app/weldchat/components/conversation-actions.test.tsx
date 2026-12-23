import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { RecordChatListItem } from '@/hooks/queries/use-weldchat-queries';
import { buildConversations } from '../lib/conversation-list';

const state = vi.hoisted(() => ({ setArchived: vi.fn(), toastError: vi.fn() }));

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast: { error: state.toastError } }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: vi.fn() }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/lib/router', () => ({
  usePathname: () => '/weldchat',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock('../hooks/use-chat-sections', () => ({
  useChatSections: () => ({ sections: [], channelSectionMap: {}, moveChannelToSection: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useArchiveChannel: mutation,
    useDeleteChannel: mutation,
    useMuteChannel: mutation,
    useUnarchiveChannel: mutation,
    useUnfollowRecordChat: mutation,
    useSetRecordChatArchived: () => ({ mutate: state.setArchived }),
    useChannels: () => ({ data: undefined }),
    useDmChannels: () => ({ data: undefined }),
  };
});

import { ConversationActionsProvider, useConversationActions } from './conversation-actions';

/** The menu of a task's chat. */
function menuOf(over: Partial<RecordChatListItem>) {
  const chat = { id: 'ch_1', type: 'entity', entityType: 'task', entityId: 'tsk_1', name: 'Ship it', ...over };
  const [entry] = buildConversations({
    channels: [],
    dms: [],
    recordChats: [chat as RecordChatListItem],
    sectionOf: () => null,
    selfId: 'u_me',
    labels: { selfDm: '', directMessage: '', unknownMember: '', group: '' },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ConversationActionsProvider>{children}</ConversationActionsProvider>
  );
  return renderHook(() => useConversationActions(), { wrapper }).result.current.actionsFor(entry);
}

describe('the menu of a record chat', () => {
  beforeEach(() => {
    state.setArchived.mockReset();
    state.toastError.mockReset();
  });

  it('archives the chat for the user, and says so when that fails', () => {
    menuOf({}).find((action) => action.key === 'archive')?.onSelect?.();
    expect(state.setArchived).toHaveBeenCalledWith(
      { entityType: 'task', entityId: 'tsk_1', channelId: 'ch_1', isArchived: true },
      expect.anything(),
    );
    state.setArchived.mock.calls[0][1].onError();
    expect(state.toastError).toHaveBeenCalledWith('sweep.weldchat.recordChats.archiveFailed');
  });

  it('unarchives a chat the user archived', () => {
    const actions = menuOf({ isArchivedForMe: true });
    expect(actions.some((action) => action.key === 'archive')).toBe(false);
    actions.find((action) => action.key === 'unarchive')?.onSelect?.();
    expect(state.setArchived.mock.calls[0][0]).toMatchObject({ isArchived: false });
  });

  it('does not offer to undo an archive that closed the chat for everyone', () => {
    const keys = menuOf({ isArchived: true }).map((action) => action.key);
    expect(keys).toContain('archive');
    expect(keys).not.toContain('unarchive');
  });
});
