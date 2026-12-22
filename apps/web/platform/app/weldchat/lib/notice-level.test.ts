import { describe, expect, it } from 'vitest';
import { alertsOnEveryMessage } from './notice-level';

const me = (settings: { isMuted?: boolean; notificationPreference?: string }) => [
  { userId: 'other', isMuted: true, notificationPreference: 'none' },
  { userId: 'me', ...settings },
];

describe('alertsOnEveryMessage', () => {
  it('alerts at the default level, whatever the others chose', () => {
    expect(alertsOnEveryMessage(me({ isMuted: false, notificationPreference: 'all' }), 'me')).toBe(true);
  });

  it('stays quiet when muted', () => {
    expect(alertsOnEveryMessage(me({ isMuted: true, notificationPreference: 'all' }), 'me')).toBe(false);
  });

  it('stays quiet at mentions and none', () => {
    expect(alertsOnEveryMessage(me({ notificationPreference: 'mentions' }), 'me')).toBe(false);
    expect(alertsOnEveryMessage(me({ notificationPreference: 'none' }), 'me')).toBe(false);
  });

  it('alerts when there is no roster or no entry', () => {
    expect(alertsOnEveryMessage(undefined, 'me')).toBe(true);
    expect(alertsOnEveryMessage([], 'me')).toBe(true);
  });
});
