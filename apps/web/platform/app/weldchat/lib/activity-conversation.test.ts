import { describe, expect, it } from 'vitest';
import { activityChannelId, isActivityInChannel } from './activity-conversation';

describe('activityChannelId', () => {
  it("uses the row's channel id when it has one", () => {
    expect(activityChannelId({ channelId: 'ch_general', actionUrl: '/weldchat/dm/ch_other' })).toBe('ch_general');
  });

  it("reads a DM's or a channel's id from the link otherwise", () => {
    expect(activityChannelId({ channelId: null, actionUrl: '/weldchat/dm/ch_mwqep8i7i3azj27z' })).toBe('ch_mwqep8i7i3azj27z');
    expect(activityChannelId({ channelId: null, actionUrl: '/weldchat/ch_abc/thread/msg_1' })).toBe('ch_abc');
  });

  it('has none for a link that names no conversation', () => {
    expect(activityChannelId({ channelId: null, actionUrl: '/weldchat/activity' })).toBeNull();
    expect(activityChannelId({ channelId: null, actionUrl: null })).toBeNull();
  });
});

describe('isActivityInChannel', () => {
  it("matches a channel's and a DM's link", () => {
    expect(isActivityInChannel({ actionUrl: '/weldchat/ch_abc?messageId=msg_1' }, 'ch_abc')).toBe(true);
    expect(isActivityInChannel({ actionUrl: '/weldchat/dm/ch_abc' }, 'ch_abc')).toBe(true);
  });

  it('does not match another conversation or no link', () => {
    expect(isActivityInChannel({ actionUrl: '/weldchat/ch_abcd' }, 'ch_abc')).toBe(false);
    expect(isActivityInChannel({ actionUrl: '/weldchat/ch_other?messageId=ch_abc' }, 'ch_abc')).toBe(false);
    expect(isActivityInChannel({ actionUrl: null }, 'ch_abc')).toBe(false);
  });
});
