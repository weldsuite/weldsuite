import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://app-api.test' }));

import {
  bootstrapFrameSrc,
  bundleSharesPlatformOrigin,
  bundleSrcFromPath,
  getBundleOrigin,
  isolateCommunityApps,
  resolveBundleOrigin,
} from './frame-src';

const api = 'https://app-api.weldsuite.org';

describe('resolveBundleOrigin', () => {
  it('keeps bundles on the API origin when nothing is configured', () => {
    expect(resolveBundleOrigin({ template: undefined, code: 'demo', apiBase: api })).toEqual({
      origin: api,
      perApp: false,
      dedicated: false,
    });
    expect(resolveBundleOrigin({ template: '  ', code: 'demo', apiBase: `${api}/` })).toEqual({ origin: api, perApp: false, dedicated: false });
  });

  it('uses a dedicated bundle origin', () => {
    expect(resolveBundleOrigin({ template: 'https://weldappcontent.net', code: 'demo', apiBase: api })).toEqual({
      origin: 'https://weldappcontent.net',
      perApp: false,
      dedicated: true,
    });
  });

  it('expands a per-app template', () => {
    expect(resolveBundleOrigin({ template: 'https://{code}.weldappcontent.net', code: 'demo', apiBase: api })).toEqual({
      origin: 'https://demo.weldappcontent.net',
      perApp: true,
      dedicated: true,
    });
  });

  it('ignores unusable values instead of building a frame URL from them', () => {
    for (const template of ['not a url', 'http://weldappcontent.net', 'https://weldappcontent.net/path', 'https://u:p@weldappcontent.net', 'javascript:alert(1)']) {
      expect(resolveBundleOrigin({ template, code: 'demo', apiBase: api })).toEqual({ origin: api, perApp: false, dedicated: false });
    }
  });

  it('ignores a localhost value on a hosted SPA, honours it locally', () => {
    const template = 'http://localhost:8788';
    expect(resolveBundleOrigin({ template, code: 'demo', apiBase: api, spaHost: 'app.weldsuite.org' }).origin).toBe(api);
    expect(resolveBundleOrigin({ template, code: 'demo', apiBase: api, spaHost: 'localhost' }).origin).toBe(template);
  });
});

describe('bundleSharesPlatformOrigin', () => {
  const platform = 'https://app.weldsuite.eu';

  it('isolates every bundle without a dedicated origin', () => {
    const fallback = resolveBundleOrigin({ template: undefined, code: 'demo', apiBase: platform });
    expect(bundleSharesPlatformOrigin(fallback, platform)).toBe(true);
    // Even when the API is on an origin of its own: the server sandboxes there.
    const apart = resolveBundleOrigin({ template: undefined, code: 'demo', apiBase: api });
    expect(bundleSharesPlatformOrigin(apart, platform)).toBe(true);
  });

  it('isolates a "dedicated" origin that is the platform origin', () => {
    const own = resolveBundleOrigin({ template: platform, code: 'demo', apiBase: api });
    expect(own.dedicated).toBe(true);
    expect(bundleSharesPlatformOrigin(own, platform)).toBe(true);
  });

  it('leaves a dedicated origin apart from the platform alone', () => {
    for (const template of ['https://weldappcontent.net', 'https://{code}.weldappcontent.net']) {
      const bundle = resolveBundleOrigin({ template, code: 'demo', apiBase: api });
      expect(bundleSharesPlatformOrigin(bundle, platform)).toBe(false);
    }
  });
});

describe('getBundleOrigin', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads VITE_USER_APP_BUNDLE_ORIGIN, defaulting to the API origin', () => {
    expect(getBundleOrigin('demo').origin).toBe('https://app-api.test');
    vi.stubEnv('VITE_USER_APP_BUNDLE_ORIGIN', 'https://{code}.weldappcontent.net');
    expect(getBundleOrigin('demo')).toEqual({
      origin: 'https://demo.weldappcontent.net',
      perApp: true,
      dedicated: true,
    });
  });
});

describe('bundleSrcFromPath', () => {
  const token = '1790000000.d3NfdGVzdA.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds the frame URL from the plain and the signed path the API mints', () => {
    expect(bundleSrcFromPath('demo', '/public/user-apps/demo/index.html')).toBe(
      'https://app-api.test/public/user-apps/demo/index.html',
    );
    expect(bundleSrcFromPath('demo', `/public/user-apps/demo/s/${token}/index.html`)).toBe(
      `https://app-api.test/public/user-apps/demo/s/${token}/index.html`,
    );
  });

  it('puts the frame on the bundle origin when one is configured', () => {
    vi.stubEnv('VITE_USER_APP_BUNDLE_ORIGIN', 'https://weldappcontent.net');
    expect(bundleSrcFromPath('demo', '/public/user-apps/demo/index.html')).toBe(
      'https://weldappcontent.net/public/user-apps/demo/index.html',
    );
  });

  it('accepts nothing but the two shapes the API mints', () => {
    for (const path of [
      '/public/user-apps/other/index.html',
      '/public/user-apps/demo/other.html',
      '/public/user-apps/demo/index.html?x=1',
      '/public/user-apps/demo/s/short/index.html',
      '/public/user-apps/demo/s/../index.html',
      `/public/user-apps/demo/s/${token}/../index.html`,
      '//evil.test/public/user-apps/demo/index.html',
      'https://evil.test/public/user-apps/demo/index.html',
      '/api/customers',
    ]) {
      expect(bundleSrcFromPath('demo', path)).toBeNull();
    }
  });
});

describe('isolateCommunityApps', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is off unless explicitly enabled', () => {
    expect(isolateCommunityApps()).toBe(false);
    vi.stubEnv('VITE_USER_APP_ISOLATE_COMMUNITY_APPS', 'true');
    expect(isolateCommunityApps()).toBe(true);
    vi.stubEnv('VITE_USER_APP_ISOLATE_COMMUNITY_APPS', '1');
    expect(isolateCommunityApps()).toBe(false);
  });
});

describe('bootstrapFrameSrc', () => {
  it('puts theme and route into the first src', () => {
    expect(bootstrapFrameSrc('https://app-api.test/public/user-apps/demo/index.html', 'dark', '/orders')).toBe(
      'https://app-api.test/public/user-apps/demo/index.html?theme=dark#orders',
    );
    expect(bootstrapFrameSrc('', 'dark', '/')).toBe('');
  });
});
