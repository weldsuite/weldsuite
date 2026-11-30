// The public entry points (api, edition, auth facade, runtime) with the native
// modules they import replaced by in-memory fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const storage = new Map<string, string>();
const reloadAppAsync = vi.fn(async (_reason?: string) => {});
const devReload = vi.fn();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: async (key: string) => {
      storage.delete(key);
    },
  },
}));
vi.mock('expo', () => ({ reloadAppAsync: (reason?: string) => reloadAppAsync(reason) }));
vi.mock('react-native', () => ({ DevSettings: { reload: () => devReload() } }));
vi.mock('expo-crypto', () => ({
  getRandomBytes: (size: number) => new Uint8Array(size),
  digestStringAsync: async () => '',
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
}));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: async () => ({ type: 'cancel' }) }));
const { buildServerRuntime } = await import('./runtime/build');
const { setMobileRuntime } = await import('./runtime/state');
const api = await import('./api/index');
const edition = await import('./edition/index');
const auth = await import('./auth/index');
const runtime = await import('./runtime/index');
const { resetServerSwitchRegistry, onLeaveServer } = await import('./runtime/switch');

const APP = { code: 'weldmail', name: 'WeldMail', requiredModules: ['mail' as const] };
const BUILD = {
  euServerUrl: 'https://app.test.weldsuite.eu',
  serverPicker: 'on',
};
const EU_CONFIG = {
  backend: 'rust',
  version: '0.3.0',
  modules: ['core', 'mail'],
  unavailableFeatures: ['mail-ai'],
  auth: {
    provider: 'oidc' as const,
    issuer: 'https://auth.test.weldsuite.eu',
    mobileClientId: 'mobile',
    accountUrl: 'https://auth.test.weldsuite.eu/ui/console/users/me',
  },
};
const euRuntime = buildServerRuntime(APP, BUILD, { kind: 'eu', origin: 'https://app.test.weldsuite.eu' }, EU_CONFIG);
// WeldID in membership mode: no workspace claim in the token.
const HEADER_CONFIG = { ...EU_CONFIG, auth: { ...EU_CONFIG.auth, workspaceSource: 'header' as const } };
const headerRuntime = buildServerRuntime(
  APP,
  BUILD,
  { kind: 'eu', origin: 'https://app.test.weldsuite.eu' },
  HEADER_CONFIG,
);

const signOutMock = vi.fn(async () => {});

function fakeOidcAuth(activeOrgId: string | null) {
  return {
    provider: 'oidc' as const,
    Provider: ({ children }: { children: ReactNode }) => children,
    useAuth: () =>
      ({
        isLoaded: true as const,
        isSignedIn: false as const,
        userId: null,
        orgId: null,
        orgSlug: null,
        getToken: async () => null,
        signOut: async () => {},
      }),
    useUser: () => ({ isLoaded: true as const, isSignedIn: false as const, user: null }),
    useOrganization: () => ({ isLoaded: true, organization: null }),
    useOrganizationList: () => ({
      isLoaded: true,
      setActive: undefined,
      userMemberships: { data: [], isLoading: false, isFetching: false, hasNextPage: false, fetchNext: undefined },
    }),
    getToken: async () => null,
    signOut: async () => {
      await signOutMock();
    },
    signIn: async () => 'cancelled' as const,
    getActiveOrgId: () => activeOrgId,
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  storage.clear();
  auth.setAuthImplementation(null);
  resetServerSwitchRegistry();
  setMobileRuntime(euRuntime);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('api', () => {
  it('reads every host from the runtime', () => {
    expect(api.apiOrigin()).toBe('https://app.test.weldsuite.eu');
    expect(api.realtimeUrl()).toBe('wss://app.test.weldsuite.eu');
    expect(api.platformUrl()).toBe('https://app.test.weldsuite.eu');
    setMobileRuntime(
      buildServerRuntime(APP, BUILD, { kind: 'self-hosted', origin: 'https://ws.acme.test' }, {
        ...EU_CONFIG,
        apiBaseUrl: 'https://api.acme.test/',
        realtimeUrl: 'wss://rt.acme.test/ws',
        env: { VITE_PLATFORM_URL: 'https://app.acme.test' },
      }),
    );
    expect(api.apiOrigin()).toBe('https://api.acme.test');
    expect(api.realtimeUrl()).toBe('wss://rt.acme.test');
    expect(api.platformUrl()).toBe('https://app.acme.test');
  });

  it('sends the app code, extra headers and the token', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);
    const { client, requestInit } = api.createMobileApiClient({
      appCode: 'weldmail',
      getToken: async () => 'token-1',
      getExtraHeaders: () => ({ 'X-Accounting-Entity-Id': 'ent_1' }),
    });
    await client.get('/workspaces');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://app.test.weldsuite.eu/api/workspaces');
    expect(new Headers(init.headers).get('X-Weld-App')).toBe('weldmail');
    expect(new Headers(init.headers).get('X-Accounting-Entity-Id')).toBe('ent_1');
    await expect(requestInit('/files/f1')).resolves.toEqual({
      url: 'https://app.test.weldsuite.eu/api/files/f1',
      headers: { Authorization: 'Bearer token-1', 'X-Accounting-Entity-Id': 'ent_1', 'X-Weld-App': 'weldmail' },
    });
    const anonymous = api.createMobileApiClient({ appCode: 'weldmail', getToken: async () => null });
    await expect(anonymous.requestInit('/files/f1')).rejects.toThrow('Authentication required');
  });

  it('tags requests with the active workspace only in OIDC header mode (weldid-auth-server.md)', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);
    const headerOf = (call: number) => new Headers((fetchMock.mock.calls[call] as unknown as [string, RequestInit])[1].headers).get('X-Weld-Workspace');

    // Claim-mode OIDC: never sent, even once the facade reports an active
    // workspace (the token already names it) — only header mode names it here.
    setMobileRuntime(euRuntime);
    auth.setAuthImplementation(fakeOidcAuth('ws_acme'));
    await api.createMobileApiClient({ appCode: 'weldmail', getToken: async () => 'token-1' }).client.get('/workspaces');
    expect(headerOf(0)).toBeNull();

    // Header mode: tags with the active workspace.
    fetchMock.mockClear();
    setMobileRuntime(headerRuntime);
    auth.setAuthImplementation(fakeOidcAuth('ws_acme'));
    const { client, requestInit } = api.createMobileApiClient({ appCode: 'weldmail', getToken: async () => 'token-1' });
    await client.get('/workspaces');
    expect(headerOf(0)).toBe('ws_acme');
    await expect(requestInit('/files/f1')).resolves.toEqual({
      url: 'https://app.test.weldsuite.eu/api/files/f1',
      headers: { Authorization: 'Bearer token-1', 'X-Weld-App': 'weldmail', 'X-Weld-Workspace': 'ws_acme' },
    });

    // Header mode, no active workspace yet: nothing sent.
    fetchMock.mockClear();
    auth.setAuthImplementation(fakeOidcAuth(null));
    await api.createMobileApiClient({ appCode: 'weldmail', getToken: async () => 'token-1' }).client.get('/workspaces');
    expect(headerOf(0)).toBeNull();
  });

  it('builds a lazy client on first use and again when the origin changes', () => {
    let origin = 'https://one.example';
    const build = vi.fn((base: string) => ({ base, hello() { return `hi from ${this.base}`; } }));
    const client = api.lazyClient(() => origin, build);
    expect(build).not.toHaveBeenCalled();
    expect(client.hello()).toBe('hi from https://one.example');
    expect(client.base).toBe('https://one.example');
    expect(build).toHaveBeenCalledTimes(1);
    origin = 'https://two.example';
    expect(client.hello()).toBe('hi from https://two.example');
    expect(build).toHaveBeenCalledTimes(2);
  });
});

describe('edition', () => {
  it('serves every module when the server lists none', () => {
    setMobileRuntime(buildServerRuntime(APP, BUILD, { kind: 'eu', origin: 'https://app.test.weldsuite.eu' }, { ...EU_CONFIG, modules: undefined, unavailableFeatures: undefined }));
    expect(edition.isModuleAvailable('agent')).toBe(true);
    expect(edition.isFeatureAvailable('mail-ai')).toBe(true);
  });

  it('hides what the EU server lacks and ignores notifications from elsewhere', () => {
    setMobileRuntime(euRuntime);
    expect(edition.getEdition()).toBe('eu');
    expect(edition.isFeatureAvailable('mail-ai')).toBe(false);
    expect(edition.isModuleAvailable('mail')).toBe(true);
    expect(edition.isModuleAvailable('core')).toBe(true);
    expect(edition.isModuleAvailable('agent')).toBe(false);
    // EU sends push through WeldSuite's Expo account (MOB-006, amended 2026-11-19).
    expect(edition.isPushAvailable()).toBe(true);
    expect(edition.isNotificationForThisServer({ threadId: 't1' })).toBe(false);
    expect(edition.isNotificationForThisServer(null)).toBe(false);
    expect(edition.isNotificationForThisServer({ server: 'https://app.test.weldsuite.eu' })).toBe(true);
    expect(edition.isNotificationForThisServer({ server: 'https://app.test.weldsuite.eu/' })).toBe(true);
    expect(edition.isNotificationForThisServer({ server: 'https://other.example' })).toBe(false);
  });

  it('keeps push off on a self-hosted server', () => {
    setMobileRuntime(
      buildServerRuntime(APP, BUILD, { kind: 'self-hosted', origin: 'https://weldsuite.acme.test' }, EU_CONFIG),
    );
    expect(edition.isPushAvailable()).toBe(false);
  });
});

describe('auth facade', () => {
  it('uses OIDC, with its account page', () => {
    const hosted = auth.useHostedSignIn();
    expect(hosted?.accountUrl).toBe('https://auth.test.weldsuite.eu/ui/console/users/me');
  });

  it('renders loaded / loading content from the provider state', () => {
    const state = { isLoaded: false };
    auth.setAuthImplementation({
      provider: 'oidc',
      Provider: ({ children }) => children,
      signIn: async () => 'cancelled',
      useAuth: () => state as never,
      useUser: () => ({ isLoaded: false, isSignedIn: undefined, user: undefined }),
      useOrganization: () => ({ isLoaded: false, organization: undefined }),
      useOrganizationList: () => ({
        isLoaded: false,
        setActive: undefined,
        userMemberships: { data: undefined, isLoading: true, isFetching: false, hasNextPage: false, fetchNext: undefined },
      }),
      getToken: async () => null,
      signOut: async () => {},
    });
    expect(auth.AuthLoaded({ children: 'app' })).toBeNull();
    expect(auth.AuthLoading({ children: 'spinner' })).not.toBeNull();
    state.isLoaded = true;
    expect(auth.AuthLoaded({ children: 'app' })).not.toBeNull();
    expect(auth.AuthLoading({ children: 'spinner' })).toBeNull();
    expect(auth.useAuth()).toBe(state);
    expect(auth.useUser().isLoaded).toBe(false);
    expect(auth.useOrganization().isLoaded).toBe(false);
    expect(auth.useOrganizationList().isLoaded).toBe(false);
  });

  it('names workspaces by workspaces.id only in header mode (WeldID)', () => {
    const created = { organizationId: 'org_acme', workspaceId: 'ws_acme' };
    expect(auth.workspaceRefOf(created)).toBe('org_acme');
    auth.setAuthImplementation(null);
    setMobileRuntime(euRuntime);
    expect(auth.workspaceRefOf(created)).toBe('org_acme');
    auth.setAuthImplementation(null);
    setMobileRuntime(headerRuntime);
    expect(auth.workspaceRefOf(created)).toBe('ws_acme');
    expect(auth.workspaceRefOf({ organizationId: 'org_acme' })).toBe('org_acme');
    expect(auth.workspaceRefOf({})).toBeNull();
  });

  it('names the workspace on requests only where the token doesn’t', () => {
    const facade = (workspaceIds?: 'organization' | 'workspace') => ({
      provider: 'oidc' as const,
      Provider: ({ children }: { children: ReactNode }) => children,
      useAuth: () => ({ orgId: 'ws_acme' }) as never,
      useUser: () => ({ isLoaded: false, isSignedIn: undefined, user: undefined }) as const,
      useOrganization: () => ({ isLoaded: false, organization: undefined }),
      useOrganizationList: () => ({
        isLoaded: false,
        setActive: undefined,
        userMemberships: { data: undefined, isLoading: true, isFetching: false, hasNextPage: false, fetchNext: undefined },
      }),
      signIn: async () => 'cancelled' as const,
      getToken: async () => null,
      signOut: async () => {},
      getActiveOrgId: () => 'ws_acme',
      workspaceIds,
    });
    auth.setAuthImplementation(facade('workspace'));
    expect(auth.useWorkspaceForRequests()).toBe('ws_acme');
    auth.setAuthImplementation(facade('organization'));
    expect(auth.useWorkspaceForRequests()).toBeNull();
  });

  it('reads the workspace list from the server it runs against', async () => {
    setMobileRuntime(headerRuntime);
    const { loadWorkspacesFromServer } = await import('./auth/oidc/adapter');
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ data: [{ id: 'ws_acme', name: 'Acme', slug: 'acme', role: 'OWNER' }, { id: 'x' }] }),
    );
    await expect(loadWorkspacesFromServer('tok', fetchImpl as unknown as typeof fetch)).resolves.toEqual([
      { id: 'ws_acme', name: 'Acme', slug: 'acme' },
    ]);
    expect(fetchImpl).toHaveBeenCalledWith('https://app.test.weldsuite.eu/api/workspaces', {
      headers: { Authorization: 'Bearer tok', Accept: 'application/json' },
    });
    const refused = vi.fn(async () => new Response('{}', { status: 500 }));
    await expect(loadWorkspacesFromServer('tok', refused as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('does nothing on sign-out before the runtime booted', async () => {
    setMobileRuntime(null);
    await expect(auth.signOutActive()).resolves.toBeUndefined();
    expect(() => auth.getAuthToken()).toThrow(/booted/);
  });
});

describe('runtime entry', () => {
  it('boots on EU and refuses addresses that are not servers', async () => {
    setMobileRuntime(null);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(EU_CONFIG)));
    const result = await runtime.bootMobileRuntime(APP, BUILD);
    expect(result.status).toBe('ready');
    expect(runtime.currentServer()).toEqual({ kind: 'eu', origin: 'https://app.test.weldsuite.eu' });
    await expect(runtime.checkServerAddress('', APP)).resolves.toEqual({ ok: false, problem: 'invalid-address' });
    await expect(runtime.checkServerAddress('http://weld.example.com', APP)).resolves.toEqual({
      ok: false,
      problem: 'insecure-address',
    });
  });

  it('checks a server before it is saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(EU_CONFIG)));
    await expect(runtime.checkServerAddress('weld.example.com', APP)).resolves.toMatchObject({
      ok: true,
      origin: 'https://weld.example.com',
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ...EU_CONFIG, modules: ['core'] })));
    await expect(runtime.checkServerOrigin('https://weld.example.com', APP)).resolves.toEqual({
      ok: false,
      problem: 'app-unavailable',
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ backend: 'workers' })));
    await expect(runtime.checkServerOrigin('https://weld.example.com', APP)).resolves.toEqual({
      ok: false,
      problem: 'not-weldsuite',
    });
  });

  it('switches: leave tasks, sign-out, save, reload (dev reload as the fallback)', async () => {
    const leave = vi.fn();
    onLeaveServer('push', leave);
    auth.setAuthImplementation(fakeOidcAuth(null));
    await runtime.switchServer({ kind: 'self-hosted', origin: 'https://weld.example.com' });
    expect(leave).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.get('weldsuite:server') ?? '{}')).toEqual({
      kind: 'self-hosted',
      origin: 'https://weld.example.com',
    });
    expect(reloadAppAsync).toHaveBeenCalledTimes(1);

    reloadAppAsync.mockRejectedValueOnce(new Error('no native reload'));
    await runtime.switchServer({ kind: 'eu' });
    expect(JSON.parse(storage.get('weldsuite:server') ?? '{}')).toEqual({ kind: 'eu' });
    expect(devReload).toHaveBeenCalledTimes(1);
  });
});
