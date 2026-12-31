/** `/auth/register` goes to the provider's sign-up form without the app, and only then. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  hosted: true,
  desktop: false,
  redirectToSignIn: vi.fn(),
  setAuthImplementation: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({
  usesHostedSignIn: () => auth.hosted,
  usesBrowserSignIn: () => auth.desktop,
  redirectToSignIn: auth.redirectToSignIn,
  setAuthImplementation: auth.setAuthImplementation,
}));
vi.mock('@/lib/auth/oidc', () => ({ createOidcAuth: vi.fn(() => ({ provider: 'oidc' })) }));
vi.mock('@/lib/desktop-auth', () => ({ desktopBrowserSignIn: () => null }));
const analytics = vi.hoisted(() => ({ initMixpanel: vi.fn(), startWeldPanel: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ initMixpanel: analytics.initMixpanel }));
vi.mock('@/lib/weldpanel', () => ({ startWeldPanel: analytics.startWeldPanel }));
const app = vi.hoisted(() => ({ renderApp: vi.fn() }));
vi.mock('../app', () => app);

import { setRuntimeConfig } from '@/lib/runtime-config';
import { startApp } from './runtime';
import { isSignUpRedirect } from './sign-up-redirect';

beforeEach(() => {
  vi.clearAllMocks();
  auth.hosted = true;
  auth.desktop = false;
  auth.redirectToSignIn.mockResolvedValue(undefined);
  const config = { auth: { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web' } };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(config)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  setRuntimeConfig(null);
  window.history.replaceState(null, '', '/');
});

describe('the sign-up redirect', () => {
  it('is /auth/register, unless the provider sent the visitor to our own form', () => {
    expect(isSignUpRedirect({ pathname: '/auth/register', search: '?utm_source=x' })).toBe(true);
    expect(isSignUpRedirect({ pathname: '/auth/register/', search: '' })).toBe(true);
    expect(isSignUpRedirect({ pathname: '/auth/register', search: '?authRequest=V2_1' })).toBe(false);
    expect(isSignUpRedirect({ pathname: '/auth/login', search: '' })).toBe(false);
    expect(isSignUpRedirect({ pathname: '/weldcrm', search: '' })).toBe(false);
  });

  it('leaves for the provider without rendering the app, keeping where to return to and the analytics', async () => {
    window.history.replaceState(null, '', '/auth/register?callbackUrl=%2Finvite');
    await startApp();
    expect(auth.redirectToSignIn).toHaveBeenCalledExactlyOnceWith({ intent: 'sign-up', returnTo: '/invite' });
    expect(app.renderApp).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(analytics.startWeldPanel).toHaveBeenCalledTimes(1));
    expect(analytics.initMixpanel).toHaveBeenCalledTimes(1);
  });

  it('takes the ad that brought the visitor along to onboarding, but not to another page', async () => {
    window.history.replaceState(null, '', '/auth/register?utm_source=google&utm_campaign=crm%20nl&other=1');
    await startApp();
    expect(auth.redirectToSignIn).toHaveBeenCalledWith({
      intent: 'sign-up',
      returnTo: '/?utm_source=google&utm_campaign=crm+nl',
    });
    window.history.replaceState(null, '', '/auth/register?utm_source=google&callbackUrl=%2Finvite');
    await startApp();
    expect(auth.redirectToSignIn).toHaveBeenLastCalledWith({ intent: 'sign-up', returnTo: '/invite' });
  });

  it('never returns to another site', async () => {
    window.history.replaceState(null, '', '/auth/register?callbackUrl=%2F%2Fevil.example');
    await startApp();
    expect(auth.redirectToSignIn).toHaveBeenCalledWith({ intent: 'sign-up', returnTo: '/' });
  });

  it.each([
    ['the provider cannot be reached', () => auth.redirectToSignIn.mockRejectedValue(new Error('offline'))],
    ['the desktop shell signs in through the browser', () => (auth.desktop = true)],
    ['there is no provider', () => (auth.hosted = false)],
  ])('shows the app when %s', async (_, arrange) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    window.history.replaceState(null, '', '/auth/register');
    await startApp();
    expect(app.renderApp).toHaveBeenCalledTimes(1);
  });

  it('leaves every other page to the app', async () => {
    window.history.replaceState(null, '', '/auth/login');
    await startApp();
    expect(auth.redirectToSignIn).not.toHaveBeenCalled();
    expect(app.renderApp).toHaveBeenCalledTimes(1);
  });
});
