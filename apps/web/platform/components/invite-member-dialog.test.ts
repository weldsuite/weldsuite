import { describe, expect, it } from 'vitest';
import { isSeatBound } from './invite-member-dialog';

const full = (limit: number | null) => ({ limit, current: limit ?? 0, atLimit: true, planName: 'Starter' });

describe('isSeatBound', () => {
  it('is seat-bound when the plan allows more users than the bought seats (Starter: 10 users, 1 seat)', () => {
    expect(isSeatBound(full(1), { loaded: true, maxMembers: 10 })).toBe(true);
  });

  it('is seat-bound on a plan without a user cap', () => {
    expect(isSeatBound(full(3), { loaded: true, maxMembers: null })).toBe(true);
    expect(isSeatBound(full(3), { loaded: true, maxMembers: undefined })).toBe(true);
  });

  it('is the plan cap when the limit reached the plan maximum', () => {
    expect(isSeatBound(full(10), { loaded: true, maxMembers: 10 })).toBe(false);
  });

  it('keeps the plan wording while the plan is unknown', () => {
    expect(isSeatBound(full(1), { loaded: false, maxMembers: null })).toBe(false);
  });

  it('is not seat-bound when the workspace is not full', () => {
    expect(isSeatBound({ limit: 5, current: 1, atLimit: false, planName: 'Starter' }, { loaded: true, maxMembers: 10 })).toBe(false);
    expect(isSeatBound(null, { loaded: true, maxMembers: 10 })).toBe(false);
  });
});
