import { describe, expect, it } from 'vitest';
import { isEndedCallRing, withoutMissedRings } from './ended-calls';

const now = new Date('2026-06-01T10:00:00Z').getTime();
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString() as never;

describe('isEndedCallRing', () => {
  it('ends a ring once nobody can answer it any more', () => {
    expect(isEndedCallRing({ notificationType: 'chat_incoming_call', createdAt: at(10) }, now)).toBe(false);
    expect(isEndedCallRing({ notificationType: 'chat_incoming_call', createdAt: at(3600) }, now)).toBe(true);
  });

  it('leaves every other notification alone', () => {
    expect(isEndedCallRing({ notificationType: 'chat_missed_call', createdAt: at(3600) }, now)).toBe(false);
  });
});

describe('withoutMissedRings', () => {
  it('keeps one line for a missed call', () => {
    const ring = { notificationType: 'chat_incoming_call', entityId: 'call_1' };
    const missed = { notificationType: 'chat_missed_call', entityId: 'call_1' };
    const otherRing = { notificationType: 'chat_incoming_call', entityId: 'call_2' };
    expect(withoutMissedRings([missed, ring, otherRing])).toEqual([missed, otherRing]);
  });
});
