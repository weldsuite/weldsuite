import { describe, expect, it, vi } from 'vitest';
import type { RuntimeConfig } from '@weldsuite/app-api-client/schemas/runtime-config';
import { hostOf, normaliseServerAddress } from './address';
import { buildServerRuntime, offersServer } from './build';
import { assessServerConfig, fetchServerConfig } from './server-config';
import {
  NoServerError,
  readServerChoice,
  resolveMobileRuntime,
  saveServerChoice,
  SERVER_CHOICE_KEY,
  type KeyValueStore,
} from './state';
import { onClearServerData, onLeaveServer, performServerSwitch, resetServerSwitchRegistry } from './switch';
import type { MobileAppIdentity, MobileBuildEnv } from './types';

const APP: MobileAppIdentity = { code: 'weldmail', name: 'WeldMail', requiredModules: ['mail'] };

const BUILD: MobileBuildEnv = {
  euServerUrl: 'https://app.test.weldsuite.eu',
  serverPicker: 'on',
};

const EU_CONFIG: RuntimeConfig = {
  backend: 'rust',
  version: '0.1.0',
  edition: 'eu',
  modules: ['core', 'mail', 'chat'],
  unavailableFeatures: ['billing', 'mail-ai'],
  realtimeUrl: 'wss://app.test.weldsuite.eu/ws',
  auth: {
    provider: 'oidc',
    issuer: 'https://auth.test.weldsuite.eu',
    clientId: 'web-client',
    mobileClientId: 'mobile-client',
    audience: 'project',
    orgClaim: 'urn:zitadel:iam:org:project:project:roles',
  },
};

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}

function jsonResponse(body: unknown, init: { status?: number; contentType?: string } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': init.contentType ?? 'application/json' },
  });
}

describe('normaliseServerAddress', () => {
  it('adds https and keeps only the origin', () => {
    expect(normaliseServerAddress(' Weld.Example.com/app?x=1 ')).toEqual({ ok: true, origin: 'https://weld.example.com' });
    expect(normaliseServerAddress('https://weld.example.com:8443/')).toEqual({ ok: true, origin: 'https://weld.example.com:8443' });
    expect(normaliseServerAddress('https://weld.example.com:443')).toEqual({ ok: true, origin: 'https://weld.example.com' });
  });

  it('refuses http unless allowed, and anything that is not a host', () => {
    expect(normaliseServerAddress('http://weld.example.com')).toEqual({ ok: false, reason: 'insecure' });
    expect(normaliseServerAddress('http://192.168.1.20:8080', { allowInsecure: true })).toEqual({
      ok: true,
      origin: 'http://192.168.1.20:8080',
    });
    expect(normaliseServerAddress('')).toEqual({ ok: false, reason: 'empty' });
    expect(normaliseServerAddress('ftp://weld.example.com')).toEqual({ ok: false, reason: 'invalid' });
    expect(normaliseServerAddress('https://user@weld.example.com')).toEqual({ ok: false, reason: 'invalid' });
    expect(normaliseServerAddress('not a host')).toEqual({ ok: false, reason: 'invalid' });
    expect(normaliseServerAddress('https://weld.example.com:99999')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('shows the host', () => {
    expect(hostOf('https://weld.example.com:8443')).toBe('weld.example.com:8443');
  });
});

describe('buildServerRuntime', () => {
  it('sends everything to one origin and signs in with the mobile client', () => {
    const runtime = buildServerRuntime(APP, BUILD, { kind: 'eu', origin: 'https://app.test.weldsuite.eu' }, EU_CONFIG);
    expect(runtime.edition).toBe('eu');
    expect(runtime.apiOrigin).toBe('https://app.test.weldsuite.eu');
    expect(runtime.realtimeUrl).toBe('wss://app.test.weldsuite.eu');
    expect(runtime.auth).toMatchObject({ provider: 'oidc', clientId: 'mobile-client', audience: 'project' });
    expect(runtime.unavailableFeatures.has('mail-ai')).toBe(true);
    expect(runtime.modules).toEqual(new Set(['core', 'mail', 'chat']));
    // EU sends through WeldSuite's Expo account; a self-hosted server can't.
    expect(runtime.pushEnabled).toBe(true);
    expect(
      buildServerRuntime(APP, BUILD, { kind: 'self-hosted', origin: 'https://ws.acme.test' }, EU_CONFIG).pushEnabled,
    ).toBe(false);
  });

  it('keeps the picker off unless the build says on', () => {
    const eu = { kind: 'eu', origin: 'https://app.test.weldsuite.eu' } as const;
    expect(buildServerRuntime(APP, BUILD, eu, EU_CONFIG).serverPickerEnabled).toBe(true);
    expect(buildServerRuntime(APP, { ...BUILD, serverPicker: undefined }, eu, EU_CONFIG).serverPickerEnabled).toBe(false);
  });

  it('refuses a document that names no sign-in the app can use', () => {
    expect(() => buildServerRuntime(APP, BUILD, { kind: 'eu', origin: 'https://x.example' }, { backend: 'rust' })).toThrow(
      /no sign-in/,
    );
  });
});

describe('assessServerConfig', () => {
  it('needs a mobile client and the app module', () => {
    expect(assessServerConfig(EU_CONFIG, APP)).toBeNull();
    expect(assessServerConfig({ ...EU_CONFIG, auth: undefined }, APP)).toBe('no-mobile-sign-in');
    expect(
      assessServerConfig({ ...EU_CONFIG, auth: { provider: 'oidc', issuer: 'https://auth.example', mobileClientId: null } }, APP),
    ).toBe('no-mobile-sign-in');
    expect(assessServerConfig(EU_CONFIG, { ...APP, requiredModules: ['agent'] })).toBe('app-unavailable');
    expect(assessServerConfig(EU_CONFIG, { ...APP, supportsServer: (c) => c.videoProvider !== 'livekit' })).toBeNull();
    expect(
      assessServerConfig({ ...EU_CONFIG, videoProvider: 'livekit' }, { ...APP, supportsServer: (c) => c.videoProvider !== 'livekit' }),
    ).toBe('app-unavailable');
  });
});

describe('fetchServerConfig', () => {
  it('accepts a Rust config.json', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(EU_CONFIG));
    await expect(fetchServerConfig('https://app.test.weldsuite.eu', { fetchImpl })).resolves.toEqual({
      ok: true,
      config: EU_CONFIG,
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://app.test.weldsuite.eu/config.json', expect.anything());
  });

  it('tells an unreachable server from one that is not WeldSuite', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(fetchServerConfig('https://x.example', { fetchImpl: down })).resolves.toEqual({ ok: false, problem: 'unreachable' });
    const html = vi.fn(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    await expect(fetchServerConfig('https://x.example', { fetchImpl: html })).resolves.toEqual({ ok: false, problem: 'not-weldsuite' });
    const workers = vi.fn(async () => jsonResponse({ backend: 'workers' }));
    await expect(fetchServerConfig('https://x.example', { fetchImpl: workers })).resolves.toEqual({ ok: false, problem: 'not-weldsuite' });
    const missing = vi.fn(async () => jsonResponse({}, { status: 404 }));
    await expect(fetchServerConfig('https://x.example', { fetchImpl: missing })).resolves.toEqual({ ok: false, problem: 'not-weldsuite' });
  });
});

describe('server choice storage', () => {
  it('round-trips and keeps EU on the build’s origin', async () => {
    const store = memoryStore();
    await saveServerChoice(store, { kind: 'eu', origin: 'https://ignored.example' });
    expect(JSON.parse(store.data.get(SERVER_CHOICE_KEY) ?? '')).toEqual({ kind: 'eu' });
    await saveServerChoice(store, { kind: 'self-hosted', origin: 'https://weld.example.com' });
    await expect(readServerChoice(store)).resolves.toEqual({ kind: 'self-hosted', origin: 'https://weld.example.com' });
  });

  it('reads the retired Global choice as nothing saved', async () => {
    await expect(readServerChoice(memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"global"}' }))).resolves.toBeNull();
  });

  it('ignores a damaged entry', async () => {
    await expect(readServerChoice(memoryStore({ [SERVER_CHOICE_KEY]: '{nope' }))).resolves.toBeNull();
    await expect(readServerChoice(memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"mars"}' }))).resolves.toBeNull();
  });
});

describe('resolveMobileRuntime', () => {
  it('is EU without a saved choice', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(EU_CONFIG));
    const result = await resolveMobileRuntime({ app: APP, build: BUILD, store: memoryStore(), fetchImpl });
    expect(result.status === 'ready' && result.runtime.edition).toBe('eu');
    expect(fetchImpl).toHaveBeenCalledWith('https://app.test.weldsuite.eu/config.json', expect.anything());
  });

  it('is EU when the build has the picker off, whatever was saved', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"self-hosted","origin":"https://ws.acme.test"}' });
    const result = await resolveMobileRuntime({
      app: APP,
      build: { ...BUILD, serverPicker: 'off' },
      store,
      fetchImpl: vi.fn(async () => jsonResponse(EU_CONFIG)),
    });
    expect(result.status === 'ready' && result.runtime.edition).toBe('eu');
  });

  it('starts on EU when the device saved the retired Global choice', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"global"}' });
    const result = await resolveMobileRuntime({
      app: APP,
      build: BUILD,
      store,
      fetchImpl: vi.fn(async () => jsonResponse(EU_CONFIG)),
    });
    expect(result.status === 'ready' && result.runtime.server).toEqual({ kind: 'eu', origin: 'https://app.test.weldsuite.eu' });
  });

  it('describes EU from its config.json and caches it', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"eu"}' });
    const fetchImpl = vi.fn(async () => jsonResponse(EU_CONFIG));
    const result = await resolveMobileRuntime({ app: APP, build: BUILD, store, fetchImpl });
    expect(result.status).toBe('ready');
    expect(result.status === 'ready' && result.runtime.apiOrigin).toBe('https://app.test.weldsuite.eu');
    expect(store.data.has('weldsuite:server-config:https://app.test.weldsuite.eu')).toBe(true);
  });

  it('starts from the cached config and refreshes it in the background', async () => {
    const store = memoryStore({
      [SERVER_CHOICE_KEY]: '{"kind":"eu"}',
      'weldsuite:server-config:https://app.test.weldsuite.eu': JSON.stringify(EU_CONFIG),
    });
    const onRefreshed = vi.fn();
    const fetchImpl = vi.fn(async () => jsonResponse({ ...EU_CONFIG, version: '0.2.0' }));
    const result = await resolveMobileRuntime({ app: APP, build: BUILD, store, fetchImpl, onRefreshed });
    expect(result.status === 'ready' && result.runtime.version).toBe('0.1.0');
    await vi.waitFor(() => expect(onRefreshed).toHaveBeenCalled());
    expect(JSON.parse(store.data.get('weldsuite:server-config:https://app.test.weldsuite.eu') ?? '').version).toBe('0.2.0');
  });

  it('asks again at start when the cached config was one the app couldn’t use', async () => {
    const store = memoryStore({
      [SERVER_CHOICE_KEY]: '{"kind":"eu"}',
      // Cached while the server had no mobile client yet.
      'weldsuite:server-config:https://app.test.weldsuite.eu': JSON.stringify({
        ...EU_CONFIG,
        auth: { ...EU_CONFIG.auth, mobileClientId: null },
      }),
    });
    const fetchImpl = vi.fn(async () => jsonResponse(EU_CONFIG));
    const result = await resolveMobileRuntime({ app: APP, build: BUILD, store, fetchImpl });
    expect(result.status).toBe('ready');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fails when an unseen server is unreachable or not usable', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"self-hosted","origin":"https://weld.example.com"}' });
    const down = vi.fn(async () => {
      throw new TypeError('offline');
    });
    await expect(resolveMobileRuntime({ app: APP, build: BUILD, store, fetchImpl: down })).resolves.toMatchObject({
      status: 'failed',
      problem: 'unreachable',
      choice: { kind: 'self-hosted', origin: 'https://weld.example.com' },
    });
    const noMail = vi.fn(async () => jsonResponse({ ...EU_CONFIG, modules: ['core'] }));
    await expect(resolveMobileRuntime({ app: APP, build: BUILD, store: memoryStore(Object.fromEntries(store.data)), fetchImpl: noMail })).resolves.toMatchObject({
      status: 'failed',
      problem: 'app-unavailable',
    });
  });

  it('refuses a build that names no EU server', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"eu"}' });
    await expect(
      resolveMobileRuntime({ app: APP, build: { ...BUILD, euServerUrl: undefined }, store, fetchImpl: vi.fn() }),
    ).rejects.toBeInstanceOf(NoServerError);
  });
});

describe('an app that lists its servers', () => {
  const EU_APP: MobileAppIdentity = { ...APP, servers: ['eu', 'self-hosted'] };
  const EU_BUILD: MobileBuildEnv = { euServerUrl: 'https://app.test.weldsuite.eu', serverPicker: 'off' };

  it('starts on the build’s EU server with nothing saved, picker on or off', async () => {
    for (const serverPicker of ['off', 'on']) {
      const fetchImpl = vi.fn(async () => jsonResponse(EU_CONFIG));
      const result = await resolveMobileRuntime({ app: EU_APP, build: { ...EU_BUILD, serverPicker }, store: memoryStore(), fetchImpl });
      expect(result.status === 'ready' && result.runtime.server).toEqual({ kind: 'eu', origin: 'https://app.test.weldsuite.eu' });
      expect(fetchImpl).toHaveBeenCalledWith('https://app.test.weldsuite.eu/config.json', expect.anything());
    }
  });

  it('ignores a saved Global choice, and a saved self-hosted one with the picker off', async () => {
    const savedGlobal = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"global"}' });
    const onEu = await resolveMobileRuntime({
      app: EU_APP,
      build: { ...EU_BUILD, serverPicker: 'on' },
      store: savedGlobal,
      fetchImpl: vi.fn(async () => jsonResponse(EU_CONFIG)),
    });
    expect(onEu.status === 'ready' && onEu.runtime.edition).toBe('eu');

    const savedOwn = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"self-hosted","origin":"https://ws.acme.test"}' });
    const pickerOff = await resolveMobileRuntime({
      app: EU_APP,
      build: EU_BUILD,
      store: savedOwn,
      fetchImpl: vi.fn(async () => jsonResponse(EU_CONFIG)),
    });
    expect(pickerOff.status === 'ready' && pickerOff.runtime.server.kind).toBe('eu');
  });

  it('keeps a saved self-hosted server while the picker is on', async () => {
    const store = memoryStore({ [SERVER_CHOICE_KEY]: '{"kind":"self-hosted","origin":"https://ws.acme.test"}' });
    const result = await resolveMobileRuntime({
      app: EU_APP,
      build: { ...EU_BUILD, serverPicker: 'on' },
      store,
      fetchImpl: vi.fn(async () => jsonResponse(EU_CONFIG)),
    });
    expect(result.status === 'ready' && result.runtime.server).toEqual({ kind: 'self-hosted', origin: 'https://ws.acme.test' });
  });

  it('refuses a build that names no EU server', async () => {
    await expect(
      resolveMobileRuntime({ app: EU_APP, build: {}, store: memoryStore(), fetchImpl: vi.fn() }),
    ).rejects.toBeInstanceOf(NoServerError);
  });

  it('offers EU and self-hosted by default, and only what it lists otherwise', () => {
    expect(offersServer(APP, 'eu')).toBe(true);
    expect(offersServer(APP, 'self-hosted')).toBe(true);
    expect(offersServer({ servers: ['eu'] }, 'self-hosted')).toBe(false);
  });
});

describe('performServerSwitch', () => {
  it('leaves, signs out, clears, saves and reloads, in that order, past failures', async () => {
    resetServerSwitchRegistry();
    const order: string[] = [];
    const store = memoryStore();
    onLeaveServer('push', async () => {
      order.push('leave');
      throw new Error('offline');
    });
    onClearServerData('cache', () => {
      order.push('clear');
    });
    await performServerSwitch(
      { kind: 'self-hosted', origin: 'https://weld.example.com' },
      {
        store,
        runtime: buildServerRuntime(APP, BUILD, { kind: 'eu', origin: 'https://app.test.weldsuite.eu' }, EU_CONFIG),
        signOut: async () => {
          order.push('signOut');
        },
        reload: async () => {
          order.push(`reload:${store.data.get(SERVER_CHOICE_KEY)}`);
        },
      },
    );
    expect(order).toEqual(['leave', 'signOut', 'clear', 'reload:{"kind":"self-hosted","origin":"https://weld.example.com"}']);
  });

  it('skips the leave tasks when the app never booted', async () => {
    resetServerSwitchRegistry();
    const leave = vi.fn();
    onLeaveServer('push', leave);
    await performServerSwitch({ kind: 'eu' }, { store: memoryStore(), runtime: null, signOut: async () => {}, reload: async () => {} });
    expect(leave).not.toHaveBeenCalled();
  });
});
