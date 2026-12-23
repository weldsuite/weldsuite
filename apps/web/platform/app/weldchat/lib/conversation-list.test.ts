import { describe, expect, it } from 'vitest';
import type { ChatChannel, ChatChannelMember, RecordChatListItem } from '@/hooks/queries/use-weldchat-queries';
import {
  buildConversations,
  countUnreadConversations,
  filterConversations,
  isOpenConversation,
  validFilter,
  type ConversationEntry,
  type ConversationSources,
  type DmConversation,
} from './conversation-list';

const labels = { selfDm: 'You', directMessage: 'Direct message', unknownMember: 'Unknown', group: 'Group' };
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 5, 10, minutes)).toISOString();

const channel = (over: Partial<ChatChannel> & { id: string }): ChatChannel =>
  ({ type: 'public', name: over.id, createdAt: at(0), ...over }) as ChatChannel;
const member = (userId: string, name?: string): ChatChannelMember => ({ userId, name }) as ChatChannelMember;
const dm = (over: Partial<DmConversation> & { id: string }): DmConversation =>
  ({ type: 'dm', createdAt: at(0), ...over }) as DmConversation;
const recordChat = (over: Partial<RecordChatListItem> & { id: string }): RecordChatListItem =>
  ({ type: 'entity', entityType: 'company', entityId: 'co_1', createdAt: at(0), ...over }) as RecordChatListItem;

function build(over: Partial<ConversationSources>): ConversationEntry[] {
  return buildConversations({
    channels: [],
    dms: [],
    recordChats: [],
    sectionOf: () => null,
    selfId: 'u_me',
    labels,
    ...over,
  });
}

describe('buildConversations', () => {
  it('puts channels, DMs, groups and record chats in one list, newest first', () => {
    const entries = build({
      channels: [channel({ id: 'ch_old', lastMessageAt: at(1) }), channel({ id: 'ch_new', lastMessageAt: at(9) })],
      dms: [
        dm({ id: 'dm_1', otherMembers: [member('u_ann', 'Ann')], lastMessageAt: at(5) }),
        dm({ id: 'dm_2', otherMembers: [member('u_ann', 'Ann'), member('u_bob', 'Bob')], lastMessageAt: at(3) }),
      ],
      recordChats: [recordChat({ id: 'rc_1', entityDisplayName: 'Acme', lastMessageAt: at(7) })],
    });
    expect(entries.map((e) => [e.id, e.kind])).toEqual([
      ['ch_new', 'channel'],
      ['rc_1', 'record'],
      ['dm_1', 'dm'],
      ['dm_2', 'group'],
      ['ch_old', 'channel'],
    ]);
  });

  it('names a DM after the other person, a group after its people, and a DM with nobody else after you', () => {
    const entries = build({
      dms: [
        dm({ id: 'dm_1', otherMembers: [member('u_ann', 'Ann')] }),
        dm({ id: 'dm_2', otherMembers: [member('u_ann', 'Ann'), member('u_bob', 'Bob')] }),
        dm({ id: 'dm_self', otherMembers: [] }),
      ],
    });
    const byId = new Map(entries.map((e) => [e.id, e]));
    expect(byId.get('dm_1')).toMatchObject({ name: 'Ann', href: '/weldchat/dm/u_ann', isSelf: false });
    expect(byId.get('dm_2')).toMatchObject({ name: 'Ann, Bob', href: '/weldchat/dm/group/dm_2' });
    expect(byId.get('dm_self')).toMatchObject({ name: 'You', href: '/weldchat/dm/u_me', isSelf: true });
  });

  it('shows two DMs with the same person once', () => {
    const entries = build({
      dms: [
        dm({ id: 'dm_1', otherMembers: [member('u_ann', 'Ann')] }),
        dm({ id: 'dm_dup', otherMembers: [member('u_ann', 'Ann')] }),
      ],
    });
    expect(entries.map((e) => e.id)).toEqual(['dm_1']);
  });

  it('leaves out DM and record channels from the channel rows, and record types this install does not list', () => {
    const entries = build({
      channels: [channel({ id: 'ch_1' }), channel({ id: 'dm_x', type: 'dm' }), channel({ id: 'rc_x', type: 'entity' })],
      recordChats: [recordChat({ id: 'rc_old', entityType: 'contact' })],
    });
    expect(entries.map((e) => e.id)).toEqual(['ch_1']);
  });

  it('marks a conversation unread when its last message is newer than the last read', () => {
    const [read, unread, neverRead] = build({
      channels: [
        channel({ id: 'a', lastMessageAt: at(3), lastReadAt: at(4) }),
        channel({ id: 'b', lastMessageAt: at(2), lastReadAt: at(1) }),
        channel({ id: 'c', lastMessageAt: at(1) }),
      ],
    });
    expect([read.unread, unread.unread, neverRead.unread]).toEqual([false, true, true]);
  });

  it('keeps no preview for an empty last message', () => {
    const [entry] = build({ channels: [channel({ id: 'a', lastMessagePreview: '   ' })] });
    expect(entry.preview).toBeNull();
  });
});

describe('filterConversations', () => {
  const entries = build({
    channels: [
      channel({ id: 'ch_general', name: 'general', lastMessageAt: at(9), lastMessagePreview: 'Lunch at noon' }),
      channel({ id: 'ch_sales', name: 'sales', lastMessageAt: at(8), lastReadAt: at(9), isMuted: true }),
    ],
    dms: [
      dm({ id: 'dm_1', otherMembers: [member('u_ann', 'Ann')], lastMessageAt: at(7), lastReadAt: at(8) }),
      dm({ id: 'dm_2', otherMembers: [member('u_ann', 'Ann'), member('u_bob', 'Bob')], isArchived: true }),
    ],
    recordChats: [recordChat({ id: 'rc_1', entityDisplayName: 'Acme', unreadMentionCount: 1 })],
    sectionOf: (id) => (id === 'ch_sales' ? 'sec_team' : null),
  });
  const ids = (list: ConversationEntry[]) => list.map((e) => e.id);

  it('narrows to one kind', () => {
    expect(ids(filterConversations(entries, 'channels', ''))).toEqual(['ch_general', 'ch_sales']);
    expect(ids(filterConversations(entries, 'dms', ''))).toEqual(['dm_1']);
    expect(ids(filterConversations(entries, 'groups', ''))).toEqual(['dm_2']);
    expect(ids(filterConversations(entries, 'records', ''))).toEqual(['rc_1']);
  });

  it('narrows to unread messages or mentions, and to the channels of a section', () => {
    expect(ids(filterConversations(entries, 'unread', ''))).toEqual(['ch_general', 'rc_1']);
    expect(ids(filterConversations(entries, 'section:sec_team', ''))).toEqual(['ch_sales']);
  });

  it('searches names and the last message, ignoring case', () => {
    expect(ids(filterConversations(entries, 'all', 'ACME'))).toEqual(['rc_1']);
    expect(ids(filterConversations(entries, 'all', 'lunch'))).toEqual(['ch_general']);
  });

  it('hides muted and archived conversations when asked', () => {
    expect(ids(filterConversations(entries, 'all', '', undefined, { hideMuted: true, hideArchived: true }))).toEqual([
      'ch_general',
      'dm_1',
      'rc_1',
    ]);
  });

  it('hides a record chat the user archived for themselves, and keeps it for who did not', () => {
    const chats = build({
      recordChats: [
        recordChat({ id: 'rc_mine', isArchived: false, isArchivedForMe: true }),
        recordChat({ id: 'rc_open', isArchived: false, isArchivedForMe: false }),
      ],
    });
    expect(chats.map((entry) => [entry.id, entry.isArchived]).sort()).toEqual([
      ['rc_mine', true],
      ['rc_open', false],
    ]);
    expect(ids(filterConversations(chats, 'all', '', undefined, { hideArchived: true }))).toEqual(['rc_open']);
  });

  it('counts unread conversations, muted ones left out', () => {
    expect(countUnreadConversations(entries)).toBe(2);
  });
});

describe('validFilter', () => {
  it('falls back to everything when the section is gone', () => {
    expect(validFilter('section:sec_gone', new Set(['sec_team']))).toBe('all');
    expect(validFilter('section:sec_team', new Set(['sec_team']))).toBe('section:sec_team');
    expect(validFilter('dms', new Set())).toBe('dms');
  });
});

describe('isOpenConversation', () => {
  it('matches the conversation and its threads, not a longer id', () => {
    expect(isOpenConversation('/w/acme/weldchat/ch_1', '/weldchat/ch_1')).toBe(true);
    expect(isOpenConversation('/w/acme/weldchat/ch_1/thread/msg_1', '/weldchat/ch_1')).toBe(true);
    expect(isOpenConversation('/w/acme/weldchat/ch_10', '/weldchat/ch_1')).toBe(false);
  });
});
