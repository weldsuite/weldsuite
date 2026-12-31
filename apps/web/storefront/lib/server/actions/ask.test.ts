import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontError, type AskAssistantInput, type AssistantReply, type RequestOptions, type Shopper, type StorefrontClient } from '@weldsuite/commerce-sdk';
import { t, type ShopAccess } from '@weldsuite/storefront-theme';
import { MAX_CHARS, MAX_MESSAGES } from '../../conversation';
import type { ShopRequest } from '../shop';
import { completeDocument } from '../site';
import { askShop } from './ask';

// The handler behind its validator: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    validator: (schema: { parse: (data: unknown) => unknown }) => ({
      handler: (handler: (context: { data: unknown }) => Promise<unknown>) => async (context: { data: unknown }) =>
        handler({ data: schema.parse(context.data) }),
    }),
  }),
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequest: () => new Request('https://shop.example.com/ask') }));

const ask = vi.fn<(input: AskAssistantInput, options?: RequestOptions) => Promise<AssistantReply>>();
const shopRequest = vi.fn<() => Promise<ShopRequest>>();
const currentShopper = vi.fn<() => Promise<Shopper | null>>();
vi.mock('../shop', () => ({ shopRequest: () => shopRequest(), currentShopper: () => currentShopper() }));

function shop(access: ShopAccess = 'public'): ShopRequest {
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
      channel: { id: 'ch_1', name: 'Shop', audience: 'b2c', currency: 'EUR', pricesIncludeTax: true, guestCheckout: true, paymentMethods: ['mollie'], assistant: true },
    },
    doc,
    client: { assistant: { ask } } as unknown as StorefrontClient,
    options: { shopperIp: '203.0.113.7' },
  };
}
const shopper: Shopper = { personId: 'per_1', email: 'buyer@example.com', firstName: null, lastName: null, phone: null, companies: [], activeCompanyId: null };
const nl = t('nl');
const answer: AssistantReply = { reply: 'Deze kom.', products: [], suggestions: ['Goedkoper?'] };
const question = (text: string) => ({ data: { messages: [{ role: 'user' as const, text }] } });

describe('askShop', () => {
  beforeEach(() => {
    ask.mockReset().mockResolvedValue(answer);
    shopRequest.mockReset().mockResolvedValue(shop());
    currentShopper.mockReset().mockResolvedValue(null);
  });
  afterEach(() => vi.restoreAllMocks());

  it("asks in the shop's language, for the shopper's own address", async () => {
    await expect(askShop(question(' Een cadeau? '))).resolves.toEqual({ ok: true, answer });
    expect(ask.mock.calls).toEqual([[{ messages: [{ role: 'user', text: 'Een cadeau?' }], locale: 'nl' }, { shopperIp: '203.0.113.7' }]]);
  });

  it('answers a guest with a sign-in message when prices need one, without asking the AI', async () => {
    shopRequest.mockResolvedValue(shop('prices_signed_in'));
    await expect(askShop(question('Een cadeau?'))).resolves.toEqual({ ok: false, message: nl.errors.codes.SESSION_REQUIRED });
    expect(ask).not.toHaveBeenCalled();
  });

  it('answers a shopper who signed in there', async () => {
    shopRequest.mockResolvedValue(shop('prices_signed_in'));
    currentShopper.mockResolvedValue(shopper);
    await expect(askShop(question('Een cadeau?'))).resolves.toEqual({ ok: true, answer });
  });

  it("says what the API refused, in the shop's language", async () => {
    ask.mockRejectedValue(new StorefrontError({ status: 429, code: 'RATE_LIMITED', message: 'Too many requests' }));
    await expect(askShop(question('Een cadeau?'))).resolves.toEqual({ ok: false, message: nl.errors.codes.RATE_LIMITED });
  });

  it.each([
    ['an error', new Error('socket hang up'), 'socket hang up'],
    ['something else', 'boom', 'unknown error'],
  ])('logs %s it does not know, and says only that it went wrong', async (_name, reason, logged) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ask.mockRejectedValue(reason);
    await expect(askShop(question('Een cadeau?'))).resolves.toEqual({ ok: false, message: nl.errors.generic });
    expect(log).toHaveBeenCalledWith('[storefront] the assistant failed:', logged);
  });

  it.each([
    ['no messages', []],
    ['an empty question', [{ role: 'user' as const, text: '   ' }]],
    ['a question that is too long', [{ role: 'user' as const, text: 'a'.repeat(MAX_CHARS + 1) }]],
    ['too many messages', Array.from({ length: MAX_MESSAGES + 1 }, () => ({ role: 'user' as const, text: 'Hoi' }))],
  ])('refuses %s', async (_name, messages) => {
    await expect(askShop({ data: { messages } })).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
  });
});
