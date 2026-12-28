import { describe, expect, it } from 'vitest';
import { groupDmName, withOtherMembers } from './other-members';

const channel = {
  id: 'ch_1',
  type: 'dm',
  name: 'Bob, Cleo',
  members: [
    { id: 'm1', userId: 'ann', name: 'Ann' },
    { id: 'm2', userId: 'bob', name: 'Bob' },
    { id: 'm3', userId: 'cleo', name: '', email: 'cleo@example.com' },
  ],
};

describe('group DM name', () => {
  it('names whoever started the chat, and not the reader', () => {
    expect(groupDmName(withOtherMembers(channel, 'bob'), 'Group')).toBe('Ann, cleo@example.com');
  });

  it('falls back to the stored name while the reader is unknown', () => {
    expect(groupDmName(withOtherMembers(channel, undefined), 'Group')).toBe('Bob, Cleo');
    expect(groupDmName(undefined, 'Group')).toBe('Group');
  });
});
