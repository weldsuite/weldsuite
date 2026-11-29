import { describe, it, expect } from 'vitest';
import { membersByName } from './members-by-name';

describe('membersByName', () => {
  it("finds a member's user id and picture by name", () => {
    const map = membersByName([
      { id: 'wm_1', userId: 'user_ada', name: 'Ada Lovelace', picture: 'https://cdn.test/ada.png' },
      { id: 'wm_2', name: 'Grace Hopper', picture: null },
      { id: 'wm_3', userId: 'user_x', name: null },
      null,
    ]);

    expect(map.get('Ada Lovelace')).toEqual({ userId: 'user_ada', picture: 'https://cdn.test/ada.png' });
    // Without a user id the workspace member id still finds them.
    expect(map.get('Grace Hopper')).toEqual({ userId: 'wm_2', picture: undefined });
    expect(map.size).toBe(2);
  });

  it('is empty while the members load', () => {
    expect(membersByName(undefined).size).toBe(0);
  });
});
