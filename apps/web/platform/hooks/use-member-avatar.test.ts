import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({
  userId: 'user_me' as string | null,
  providerImage: 'https://img.provider.test/me.png',
  profile: undefined as { picture: string } | undefined,
  profileError: false,
  email: undefined as string | undefined,
  members: undefined as Array<{ id?: string; userId: string; email?: string; picture?: string | null; letterAvatar?: string }> | undefined,
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ userId: state.userId }),
  useUser: () => ({
    user: state.userId
      ? { id: state.userId, imageUrl: state.providerImage, primaryEmailAddress: state.email ? { emailAddress: state.email } : null }
      : undefined,
  }),
}));
vi.mock('@/hooks/queries/use-self-profile-queries', () => ({
  useSelfProfile: () => ({ data: state.profile, isError: state.profileError }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMemberDirectory: () => ({ data: state.members ? { data: state.members } : undefined }),
}));

import { useCurrentUserAvatar, useMemberAvatar } from './use-member-avatar';

beforeEach(() => {
  state.userId = 'user_me';
  state.profile = undefined;
  state.profileError = false;
  state.members = undefined;
  state.email = undefined;
});

describe('useCurrentUserAvatar', () => {
  it('shows the picture uploaded in profile settings, not the provider image', () => {
    state.profile = { picture: 'https://cdn.test/avatars/me_2.png' };
    const { result } = renderHook(() => useCurrentUserAvatar());
    expect(result.current).toBe('https://cdn.test/avatars/me_2.png');
  });

  it('falls back to the provider image when the profile has no picture', () => {
    state.profile = { picture: '' };
    const { result } = renderHook(() => useCurrentUserAvatar());
    expect(result.current).toBe('https://img.provider.test/me.png');
  });

  it('falls back to the provider image when the profile cannot be read', () => {
    state.profileError = true;
    const { result } = renderHook(() => useCurrentUserAvatar());
    expect(result.current).toBe('https://img.provider.test/me.png');
  });

  it('shows nothing while the profile loads, so the old image never flashes', () => {
    const { result } = renderHook(() => useCurrentUserAvatar());
    expect(result.current).toBeUndefined();
  });
});

describe('useMemberAvatar', () => {
  it("prefers a teammate's current picture over the one copied onto the row", () => {
    state.members = [{ id: 'wm_1', userId: 'user_ada', picture: 'https://cdn.test/avatars/ada_new.png' }];
    const { result } = renderHook(() => useMemberAvatar('user_ada', 'https://cdn.test/avatars/ada_old.png'));
    expect(result.current).toBe('https://cdn.test/avatars/ada_new.png');
  });

  it('finds a member by workspace member id too', () => {
    state.members = [{ id: 'wm_1', userId: 'user_ada', picture: 'https://cdn.test/avatars/ada.png' }];
    const { result } = renderHook(() => useMemberAvatar('wm_1'));
    expect(result.current).toBe('https://cdn.test/avatars/ada.png');
  });

  it("uses the row's picture while the directory loads and for non-members", () => {
    const { result: loading } = renderHook(() => useMemberAvatar('user_ada', 'https://cdn.test/row.png'));
    expect(loading.current).toBe('https://cdn.test/row.png');

    state.members = [{ userId: 'user_bob', picture: 'https://cdn.test/bob.png' }];
    const { result: guest } = renderHook(() => useMemberAvatar('guest_1', 'https://cdn.test/guest.png'));
    expect(guest.current).toBe('https://cdn.test/guest.png');
  });

  it("resolves the signed-in user's own messages to their profile picture", () => {
    state.profile = { picture: 'https://cdn.test/avatars/me_2.png' };
    state.members = [{ userId: 'user_me', picture: 'https://cdn.test/avatars/me_1.png' }];
    const { result } = renderHook(() => useMemberAvatar('user_me', 'https://cdn.test/avatars/me_0.png'));
    expect(result.current).toBe('https://cdn.test/avatars/me_2.png');
  });

  it('finds a member by email when the row has no id, ignoring case', () => {
    state.members = [{ userId: 'user_ada', email: 'ada@example.com', picture: 'https://cdn.test/avatars/ada.png' }];
    const { result } = renderHook(() => useMemberAvatar(null, 'https://cdn.test/sender.png', ' Ada@Example.com '));
    expect(result.current).toBe('https://cdn.test/avatars/ada.png');
  });

  it('prefers the id over the email, and falls back to the email for an unknown id', () => {
    state.members = [
      { userId: 'user_ada', email: 'ada@example.com', picture: 'https://cdn.test/avatars/ada.png' },
      { userId: 'user_bob', email: 'bob@example.com', picture: 'https://cdn.test/avatars/bob.png' },
    ];
    const { result: byId } = renderHook(() => useMemberAvatar('user_bob', undefined, 'ada@example.com'));
    expect(byId.current).toBe('https://cdn.test/avatars/bob.png');
    const { result: byEmail } = renderHook(() => useMemberAvatar('emp_1', undefined, 'ada@example.com'));
    expect(byEmail.current).toBe('https://cdn.test/avatars/ada.png');
  });

  it('ignores a blank email, and looks the signed-in user up by their profile even with an email', () => {
    state.members = [{ userId: 'user_ada', email: 'ada@example.com', picture: 'https://cdn.test/avatars/ada.png' }];
    const { result: blank } = renderHook(() => useMemberAvatar(null, 'https://cdn.test/row.png', '   '));
    expect(blank.current).toBe('https://cdn.test/row.png');

    state.profile = { picture: 'https://cdn.test/avatars/me.png' };
    const { result: self } = renderHook(() => useMemberAvatar('user_me', undefined, 'ada@example.com'));
    expect(self.current).toBe('https://cdn.test/avatars/me.png');
  });

  it("keeps the row's picture, or none, for a member found by email who has no picture", () => {
    state.members = [{ userId: 'user_ada', email: 'ada@example.com', picture: null }];
    const { result: withRow } = renderHook(() => useMemberAvatar(null, 'https://cdn.test/row.png', 'ada@example.com'));
    expect(withRow.current).toBe('https://cdn.test/row.png');
    const { result: bare } = renderHook(() => useMemberAvatar(null, null, 'ada@example.com'));
    expect(bare.current).toBeUndefined();
  });

  it("keeps the row's picture for an email that is no member", () => {
    state.members = [{ userId: 'user_ada', email: 'ada@example.com', picture: 'https://cdn.test/avatars/ada.png' }];
    const { result } = renderHook(() => useMemberAvatar(undefined, 'https://cdn.test/outsider.png', 'someone@else.test'));
    expect(result.current).toBe('https://cdn.test/outsider.png');
  });

  it('knows the signed-in user by email too, whose picture the directory may not have', () => {
    state.email = 'me@example.com';
    state.profile = { picture: '' };
    state.members = [{ userId: 'user_me', email: 'me@example.com', picture: null }];
    const { result } = renderHook(() => useMemberAvatar(null, null, 'Me@Example.com'));
    expect(result.current).toBe('https://img.provider.test/me.png');
  });

  it("shows a member without a picture the letter avatar of their account, after the row's picture", () => {
    state.members = [{ userId: 'user_ada', email: 'ada@example.com', picture: null, letterAvatar: 'https://id.test/avatars/v1/3-41.svg' }];
    const { result: bare } = renderHook(() => useMemberAvatar(null, null, 'ada@example.com'));
    expect(bare.current).toBe('https://id.test/avatars/v1/3-41.svg');
    const { result: withRow } = renderHook(() => useMemberAvatar('user_ada', 'https://cdn.test/row.png'));
    expect(withRow.current).toBe('https://cdn.test/row.png');
  });

  it('returns nothing without a picture anywhere, so initials show', () => {
    state.members = [{ userId: 'user_ada', picture: null }];
    const { result } = renderHook(() => useMemberAvatar('user_ada'));
    expect(result.current).toBeUndefined();
  });
});
