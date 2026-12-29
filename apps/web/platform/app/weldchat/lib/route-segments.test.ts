import { describe, expect, it } from 'vitest';
import { isChannelId, NON_CHANNEL_SEGMENTS, openConversationId, showsConversationList } from './route-segments';

describe('openConversationId', () => {
  it('reads the id of a conversation, whatever its kind, and of its thread', () => {
    expect(openConversationId('/weldchat/ch_123')).toBe('ch_123');
    expect(openConversationId('/weldchat/ch_123/thread/msg_9')).toBe('ch_123');
  });

  it('counts a DM link by person as an open conversation', () => {
    expect(openConversationId('/weldchat/dm/user_42')).toBe('user_42');
    expect(showsConversationList('/weldchat/dm/user_42')).toBe(true);
  });

  it('reads the channel id of an old group DM address, not the literal "group"', () => {
    expect(openConversationId('/weldchat/dm/group/ch_grp')).toBe('ch_grp');
  });

  it.each(['/weldchat', '/weldchat/', '/weldchat/dm', '/weldchat/dm/', '/weldchat/dm/group', undefined, null])(
    'finds no conversation in %s',
    (path) => {
      expect(openConversationId(path)).toBe('');
    },
  );

  it.each([...NON_CHANNEL_SEGMENTS])('never counts the sibling route "%s" as a channel', (segment) => {
    expect(openConversationId(`/weldchat/${segment}`)).toBe('');
  });

  it('covers every WeldChat sibling route', () => {
    for (const segment of ['dm', 'activity', 'drafts', 'directories', 'bookmarks', 'records', 'search', 'thread', 'analytics']) {
      expect(NON_CHANNEL_SEGMENTS.has(segment)).toBe(true);
    }
  });
});

describe('isChannelId', () => {
  it("tells a conversation's id from a person's", () => {
    expect(isChannelId('ch_mwqep8i7i3azj27z')).toBe(true);
    expect(isChannelId('user_42')).toBe(false);
    expect(isChannelId('301234567890123456')).toBe(false);
  });
});
