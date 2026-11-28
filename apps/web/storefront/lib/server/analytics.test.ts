import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteSettings } from '@weldsuite/storefront-theme';
import { collectorAddress, shopAnalytics } from './analytics';
import { rendererConfig } from './config';

const INSTALL = 'https://app.weldsuite.example';

function settings(analytics: SiteSettings['analytics'], cookieBanner = false): SiteSettings {
  return { access: 'public', analytics, cookieBanner };
}

describe('shop analytics', () => {
  it("loads from the install's collector when the site sets only the project key", () => {
    // What the theme editor writes: the key alone.
    expect(shopAnalytics(settings({ weldpanelProjectKey: ' wpk_1 ' }), INSTALL)).toEqual({
      projectKey: 'wpk_1',
      collectorUrl: INSTALL,
      banner: false,
    });
  });

  it("prefers the site's own collector", () => {
    const own = settings({ weldpanelProjectKey: 'wpk_1', collectorUrl: 'https://stats.shop.example/' }, true);
    expect(shopAnalytics(own, INSTALL)).toEqual({ projectKey: 'wpk_1', collectorUrl: 'https://stats.shop.example', banner: true });
  });

  it('falls back to the install when the site names no usable collector', () => {
    const odd = settings({ weldpanelProjectKey: 'wpk_1', collectorUrl: 'javascript:alert(1)' });
    expect(shopAnalytics(odd, INSTALL)?.collectorUrl).toBe(INSTALL);
  });

  it('loads nothing without a project key or without any collector', () => {
    expect(shopAnalytics(settings(undefined), INSTALL)).toBeNull();
    expect(shopAnalytics(settings({ weldpanelProjectKey: '  ', collectorUrl: INSTALL }), INSTALL)).toBeNull();
    expect(shopAnalytics(settings({ weldpanelProjectKey: 'wpk_1' }), null)).toBeNull();
  });

  it('keeps a collector path and drops trailing slashes', () => {
    expect(collectorAddress('https://app.weldsuite.example/public/panel//')).toBe('https://app.weldsuite.example/public/panel');
    expect(collectorAddress('ftp://app.weldsuite.example')).toBeNull();
    expect(collectorAddress('not a url')).toBeNull();
    expect(collectorAddress(undefined)).toBeNull();
  });
});

describe('renderer config', () => {
  beforeEach(() => {
    vi.stubEnv('STOREFRONT_API_URL', 'http://api.test');
    vi.stubEnv('STOREFRONT_RENDERER_SECRET', `s_${crypto.randomUUID()}`);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the install's WeldPanel collector", () => {
    vi.stubEnv('PANEL_COLLECTOR_URL', ' https://app.weldsuite.example/ ');
    expect(rendererConfig().panelCollectorUrl).toBe('https://app.weldsuite.example');
  });

  it('has no collector when none is set', () => {
    vi.stubEnv('PANEL_COLLECTOR_URL', '');
    expect(rendererConfig().panelCollectorUrl).toBeNull();
  });
});
