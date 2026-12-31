import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isNotFound, isRedirect } from '@tanstack/react-router';
import type { Shopper, StorefrontClient } from '@weldsuite/commerce-sdk';
import type { ShopAccess } from '@weldsuite/storefront-theme';
import type { ShopRequest } from '../shop';
import { completeDocument } from '../site';
import { getAskPage } from './ask';

// The handler itself: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: <T>(handler: T) => handler }),
}));

const shopRequest = vi.fn<() => Promise<ShopRequest>>();
const currentShopper = vi.fn<() => Promise<Shopper | null>>();
vi.mock('../shop', () => ({ shopRequest: () => shopRequest(), currentShopper: () => currentShopper() }));

function shop({ assistant, access = 'public' }: { assistant?: boolean; access?: ShopAccess }): ShopRequest {
  const doc = completeDocument({ settings: { access } });
  return {
    request: new Request('https://shop.example.com/ask'),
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
      channel: { id: 'ch_1', name: 'Shop', audience: 'b2c', currency: 'EUR', pricesIncludeTax: true, guestCheckout: true, paymentMethods: ['mollie'], assistant },
    },
    doc,
    client: {} as StorefrontClient,
    options: {},
  };
}
const shopper: Shopper = { personId: 'per_1', email: 'buyer@example.com', firstName: null, lastName: null, phone: null, companies: [], activeCompanyId: null };
/** What the loader threw: a 404 or a redirect. */
const thrown = () => getAskPage().then(() => null, (reason: unknown) => reason);

describe('the /ask page', () => {
  beforeEach(() => {
    shopRequest.mockReset();
    currentShopper.mockReset().mockResolvedValue(null);
  });

  it("opens with a title in the shop's language, and stays out of search engines", async () => {
    shopRequest.mockResolvedValue(shop({ assistant: true }));
    const { head } = await getAskPage();
    expect(head.title).toContain('Vraag het de winkel');
    expect(head.noindex).toBe(true);
  });

  it.each([false, undefined])('is not found in a shop without the assistant (%s)', async (assistant) => {
    shopRequest.mockResolvedValue(shop({ assistant }));
    expect(isNotFound(await thrown())).toBe(true);
  });

  it.each<ShopAccess>(['prices_signed_in', 'signed_in'])('asks a guest to sign in first when prices need it (%s)', async (access) => {
    shopRequest.mockResolvedValue(shop({ assistant: true, access }));
    const reason = await thrown();
    if (!isRedirect(reason)) throw new Error('expected a redirect');
    expect(reason.options.href).toBe('/account?next=%2Fask');
  });

  it('opens for a shopper who signed in', async () => {
    shopRequest.mockResolvedValue(shop({ assistant: true, access: 'signed_in' }));
    currentShopper.mockResolvedValue(shopper);
    await expect(getAskPage()).resolves.toHaveProperty('head');
  });
});
