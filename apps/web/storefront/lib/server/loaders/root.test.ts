import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontClient } from '@weldsuite/commerce-sdk';
import type { SiteSettings } from '@weldsuite/storefront-theme';
import type { ShopRequest } from '../shop';
import { completeDocument } from '../site';
import { getShop } from './root';

// The handler itself: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: <T>(handler: T) => handler }),
}));

const shopRequest = vi.fn<() => Promise<ShopRequest>>();
vi.mock('../shop', () => ({
  shopRequest: () => shopRequest(),
  currentShopper: async () => null,
  currentCart: async () => null,
  activeCompany: () => null,
}));
vi.mock('../session', () => ({ getConsent: () => null }));

function shop(settings: Partial<SiteSettings>): ShopRequest {
  const doc = completeDocument({ settings });
  return {
    request: new Request('https://shop.example.com/'),
    host: 'shop.example.com',
    https: true,
    site: {
      workspaceId: 'ws_1',
      channelId: 'ch_1',
      siteId: 'sfs_1',
      host: 'shop.example.com',
      primaryHost: 'shop.example.com',
      primaryOrigin: 'https://shop.example.com',
      origins: ['https://shop.example.com'],
      locale: 'nl',
      visibility: 'live',
      preview: false,
      version: { id: 'sfv_1', number: 1, document: doc },
      channel: { id: 'ch_1', name: 'Shop', audience: 'b2c', currency: 'EUR', pricesIncludeTax: true, guestCheckout: true, paymentMethods: ['mollie'] },
    },
    doc,
    client: {} as StorefrontClient,
    options: {},
  };
}

describe('the shop payload', () => {
  beforeEach(() => {
    vi.stubEnv('STOREFRONT_API_URL', 'http://api.test');
    vi.stubEnv('STOREFRONT_RENDERER_SECRET', `s_${crypto.randomUUID()}`);
    vi.stubEnv('PANEL_COLLECTOR_URL', 'https://app.weldsuite.example');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    shopRequest.mockReset();
  });

  it("loads WeldPanel from the install's collector for a shop with only a project key", async () => {
    shopRequest.mockResolvedValue(shop({ analytics: { weldpanelProjectKey: 'wpk_1' } }));
    const payload = await getShop();
    expect(payload.analytics).toEqual({ projectKey: 'wpk_1', collectorUrl: 'https://app.weldsuite.example', banner: false });
    expect(payload.locale).toBe('nl');
  });

  it('loads nothing for a shop without a project key', async () => {
    shopRequest.mockResolvedValue(shop({}));
    expect((await getShop()).analytics).toBeNull();
  });
});
