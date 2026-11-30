import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  canStepUp,
  completeSignIn,
  getAuthToken,
  redirectToSignIn,
  useAuth,
  useOrganization,
  useOrganizationList,
  usesBrowserSignIn,
  usesHostedSignIn,
  usesPlatformSignIn,
  useUser,
} from './index';

describe('auth facade before an identity provider is configured', () => {
  it('has nobody signed in', async () => {
    const { result } = renderHook(() => ({
      auth: useAuth(),
      user: useUser(),
      organization: useOrganization(),
      list: useOrganizationList({ userMemberships: true }),
    }));
    expect(result.current.auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, orgId: null });
    expect(result.current.user).toEqual({ isLoaded: true, isSignedIn: false, user: null });
    expect(result.current.organization).toEqual({ isLoaded: true, organization: null });
    expect(result.current.list.userMemberships.data).toEqual([]);
    await expect(getAuthToken()).resolves.toBeNull();
    await expect(result.current.auth.getToken()).resolves.toBeNull();
  });

  it('offers no way to sign in', async () => {
    expect(usesHostedSignIn()).toBe(false);
    expect(usesPlatformSignIn()).toBe(false);
    expect(usesBrowserSignIn()).toBe(false);
    expect(canStepUp()).toBe(false);
    await expect(redirectToSignIn()).resolves.toBeUndefined();
    await expect(completeSignIn()).resolves.toBe('/');
  });
});
