/**
 * The boot reads `/config.json` first, picks the identity provider, and only
 * then imports the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ order: [] as string[] }));

vi.mock('../app', () => ({
  renderApp: vi.fn(() => calls.order.push('render')),
}));
vi.mock('@weldsuite/i18n/locales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n/locales')>()),
  // `lib/i18n/date-locale` registers the date-fns locales through this when it is first imported.
  registerLocaleDependency: vi.fn(() => {
    calls.order.push('date-locale');
  }),
  loadLocale: vi.fn(async () => {
    calls.order.push('locale');
  }),
}));
vi.mock('@/lib/auth/oidc', () => ({
  createOidcAuth: vi.fn(() => ({ provider: 'oidc' })),
}));
vi.mock('@/lib/auth', () => ({
  setAuthImplementation: vi.fn(),
}));
const desktop = vi.hoisted(() => ({ browserSignIn: null as unknown }));
vi.mock('@/lib/desktop-auth', () => ({
  desktopBrowserSignIn: () => desktop.browserSignIn,
}));

import { renderApp } from '../app';
import { setAuthImplementation } from '@/lib/auth';
import { createOidcAuth } from '@/lib/auth/oidc';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { startApp as startRuntime } from './runtime';

let fetchMock: ReturnType<typeof vi.fn>;

function serve(body: unknown) {
  fetchMock.mockImplementation(async () => {
    calls.order.push('config');
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
}

beforeEach(() => {
  calls.order = [];
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  setRuntimeConfig(null);
});

describe('boot', () => {
  it('reads /config.json before importing and rendering the app', async () => {
    serve({ backend: 'rust', modules: ['core'] });
    await startRuntime();
    expect(fetchMock).toHaveBeenCalledWith('/config.json', expect.anything());
    expect(calls.order.indexOf('config')).toBeLessThan(calls.order.indexOf('render'));
    expect(renderApp).toHaveBeenCalledTimes(1);
    expect(setAuthImplementation).not.toHaveBeenCalled();
  });

  it('registers the date locales before it loads the stored language', async () => {
    serve({ backend: 'rust', modules: ['core'] });
    // The registration happens when `date-locale` is first evaluated: start from a clean module registry.
    vi.resetModules();
    const { startApp } = await import('./runtime');
    await startApp();
    expect(calls.order).toContain('date-locale');
    expect(calls.order.indexOf('date-locale')).toBeLessThan(calls.order.indexOf('locale'));
    expect(calls.order.indexOf('locale')).toBeLessThan(calls.order.indexOf('render'));
  });

  it('switches to OIDC when the backend names it', async () => {
    const auth = { provider: 'oidc', issuer: 'https://id.example.eu', clientId: '300', orgClaim: 'roles' };
    serve({ backend: 'rust', auth });
    await startRuntime();
    expect(createOidcAuth).toHaveBeenCalledWith(auth);
    expect(setAuthImplementation).toHaveBeenCalledWith({ provider: 'oidc' });
  });

  it('signs the desktop shell in with the desktop app’s client, through the system browser', async () => {
    const browserSignIn = { start: vi.fn() };
    desktop.browserSignIn = browserSignIn;
    try {
      const auth = { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web', desktopClientId: 'desktop' };
      serve({ backend: 'rust', auth });
      await startRuntime();
      expect(createOidcAuth).toHaveBeenCalledWith({ ...auth, clientId: 'desktop' }, { browserSignIn });

      // No desktop client named: the shell signs in inside its window, as before.
      vi.mocked(createOidcAuth).mockClear();
      const webOnly = { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web' };
      serve({ backend: 'rust', auth: webOnly });
      await startRuntime();
      expect(createOidcAuth).toHaveBeenCalledWith(webOnly);
    } finally {
      desktop.browserSignIn = null;
    }
  });

  it('uses the web client in a browser even when a desktop client is named', async () => {
    const auth = { provider: 'oidc', issuer: 'https://id.example.eu', clientId: 'web', desktopClientId: 'desktop' };
    serve({ backend: 'rust', auth });
    await startRuntime();
    expect(createOidcAuth).toHaveBeenCalledWith(auth);
  });

  it('stays signed out when the OIDC block has no client id', async () => {
    serve({ auth: { provider: 'oidc', issuer: 'https://id.example.eu', clientId: null } });
    await startRuntime();
    expect(setAuthImplementation).not.toHaveBeenCalled();
    expect(renderApp).toHaveBeenCalledTimes(1);
  });

  it('still renders when /config.json is missing', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));
    await startRuntime();
    expect(setAuthImplementation).not.toHaveBeenCalled();
    expect(renderApp).toHaveBeenCalledTimes(1);
  });
});
