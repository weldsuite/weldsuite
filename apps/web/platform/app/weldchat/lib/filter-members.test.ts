import { describe, it, expect } from 'vitest';
import { filterMembers } from './filter-members';

describe('filterMembers', () => {
  it('offers each person once, by name or else email, in alphabetical order', () => {
    expect(
      filterMembers([
        { userId: 'user_zoe', name: 'Zoë', picture: 'https://cdn.test/zoe.png' },
        { userId: 'user_ada', name: 'Ada' },
        { userId: 'user_ada_2', name: 'Ada' },
        { userId: 'user_bob', email: 'bob@example.com' },
        { userId: 'user_none' },
      ]),
    ).toEqual([
      { label: 'Ada', userId: 'user_ada', avatar: undefined },
      { label: 'bob@example.com', userId: 'user_bob', avatar: undefined },
      { label: 'Zoë', userId: 'user_zoe', avatar: 'https://cdn.test/zoe.png' },
    ]);
  });

  it('is empty while the members load', () => {
    expect(filterMembers(undefined)).toEqual([]);
  });
});
