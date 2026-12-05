import { describe, expect, it } from 'vitest';
import { parseRuntimeConfig, RUNTIME_CONFIG_PATH } from './runtime-config';

const OIDC = {
  provider: 'oidc',
  issuer: 'https://auth.example.eu',
  clientId: 'web',
  mobileClientId: 'mobile',
  desktopClientId: 'desktop',
  audience: 'project',
  orgClaim: 'urn:zitadel:iam:org:project:project:roles',
};

describe('runtime config (/config.json)', () => {
  it('lives at /config.json', () => {
    expect(RUNTIME_CONFIG_PATH).toBe('/config.json');
  });

  it('reads a Kubernetes document with the web, mobile and desktop OIDC clients', () => {
    const config = parseRuntimeConfig({
      backend: 'rust',
      version: '0.3.0',
      edition: 'eu',
      modules: ['core', 'mail'],
      unavailableFeatures: ['billing'],
      apiBaseUrl: 'https://app.example.eu',
      realtimeUrl: 'wss://app.example.eu/ws',
      videoProvider: 'livekit',
      auth: { ...OIDC, signIn: 'platform' },
      env: { VITE_MAPBOX_ACCESS_TOKEN: 'pk.x' },
    });
    expect(config?.auth).toMatchObject({
      provider: 'oidc',
      clientId: 'web',
      mobileClientId: 'mobile',
      desktopClientId: 'desktop',
      signIn: 'platform',
    });
    expect(config?.modules).toEqual(['core', 'mail']);
  });

  it('reads an empty document, and refuses a provider it does not know (Clerk is gone)', () => {
    expect(parseRuntimeConfig({})).toEqual({});
    expect(parseRuntimeConfig({ auth: { provider: 'clerk', publishableKey: 'pk_test_x' } })).toBeNull();
  });

  it('treats an unknown signIn value as the provider pages and ignores unknown fields', () => {
    const config = parseRuntimeConfig({ auth: { ...OIDC, signIn: 'magic' }, futureField: true });
    expect(config?.auth).toMatchObject({ provider: 'oidc' });
    expect(config?.auth && 'signIn' in config.auth ? config.auth.signIn : undefined).toBeUndefined();
    expect(config).not.toHaveProperty('futureField');
  });

  it('reads a WeldID document: header workspace source, and null scopes meaning none', () => {
    const config = parseRuntimeConfig({
      auth: {
        ...OIDC,
        orgClaim: undefined,
        audienceScope: null,
        organizationScope: null,
        accountUrl: 'https://auth.example.eu/account',
        identityProvider: 'weldid',
        workspaceSource: 'header',
      },
    });
    expect(config?.auth).toMatchObject({
      provider: 'oidc',
      audienceScope: null,
      organizationScope: null,
      accountUrl: 'https://auth.example.eu/account',
      identityProvider: 'weldid',
      workspaceSource: 'header',
    });
  });

  it('treats an unknown workspaceSource as absent (today\'s claim behaviour)', () => {
    const config = parseRuntimeConfig({ auth: { ...OIDC, workspaceSource: 'magic' } });
    expect(config?.auth && 'workspaceSource' in config.auth ? config.auth.workspaceSource : undefined).toBeUndefined();
  });

  it('treats an identity provider this build does not know as some other provider', () => {
    const config = parseRuntimeConfig({ auth: { ...OIDC, identityProvider: 'keycloak' } });
    expect(config?.auth).toMatchObject({ provider: 'oidc' });
    expect(config?.auth && 'identityProvider' in config.auth ? config.auth.identityProvider : undefined).toBeUndefined();
  });

  describe('licence', () => {
    it('is absent when the backend sends none', () => {
      expect(parseRuntimeConfig({})?.licence).toBeUndefined();
    });

    it('reads a valid licence with its dates and days left', () => {
      const config = parseRuntimeConfig({
        licence: {
          state: 'valid',
          expiresAt: '2027-12-05T00:00:00Z',
          readOnlyAt: '2028-01-04T00:00:00Z',
          daysLeft: 12,
        },
      });
      expect(config?.licence).toEqual({
        state: 'valid',
        expiresAt: '2027-12-05T00:00:00Z',
        readOnlyAt: '2028-01-04T00:00:00Z',
        daysLeft: 12,
      });
    });

    it('reads community without dates', () => {
      expect(parseRuntimeConfig({ licence: { state: 'community' } })?.licence).toEqual({ state: 'community' });
    });

    it('keeps the document when the state is one this build does not know', () => {
      const config = parseRuntimeConfig({ licence: { state: 'suspended' }, edition: 'self-hosted' });
      expect(config?.edition).toBe('self-hosted');
      expect(config?.licence?.state).toBe('community');
    });

    it('treats a block it cannot read as absent', () => {
      const config = parseRuntimeConfig({ licence: 'valid', edition: 'self-hosted' });
      expect(config?.edition).toBe('self-hosted');
      expect(config?.licence).toBeUndefined();
    });

    it('drops a bad field instead of the block', () => {
      const config = parseRuntimeConfig({ licence: { state: 'grace', daysLeft: 'soon', expiresAt: 5 } });
      expect(config?.licence).toEqual({ state: 'grace' });
    });
  });

  it('refuses a document that breaks the contract', () => {
    expect(parseRuntimeConfig(null)).toBeNull();
    expect(parseRuntimeConfig('<html>')).toBeNull();
    expect(parseRuntimeConfig({ auth: { provider: 'saml' } })).toBeNull();
    expect(parseRuntimeConfig({ auth: { provider: 'oidc', issuer: 'not a url' } })).toBeNull();
    expect(parseRuntimeConfig({ modules: 'core' })).toBeNull();
  });
});
