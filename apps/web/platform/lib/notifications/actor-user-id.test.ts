import { describe, it, expect } from 'vitest';
import { notificationActorUserId } from './actor-user-id';

describe('notificationActorUserId', () => {
  it("is a member actor's user id", () => {
    expect(notificationActorUserId({ type: 'user', id: 'user_ada' })).toBe('user_ada');
  });

  it('is nothing for a member without an id, a contact, the system or no actor', () => {
    expect(notificationActorUserId({ type: 'user', id: null })).toBeUndefined();
    expect(notificationActorUserId({ type: 'contact', id: 'ct_1' })).toBeUndefined();
    expect(notificationActorUserId({ type: 'system', id: null })).toBeUndefined();
    expect(notificationActorUserId(null)).toBeUndefined();
  });
});
