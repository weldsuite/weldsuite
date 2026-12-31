/**
 * `/ask` as it is drawn (components/ask-page.tsx). This package has no DOM to
 * test in, so the page is drawn with react-dom/server, and typing, a press or
 * a submit goes to the handler the page put on that element. The conversation
 * outlives the page (it is kept for the tab), so drawing the page again shows
 * what came of it.
 */

import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantReply } from '@weldsuite/commerce-sdk';
import type { ShopInfo } from '@weldsuite/storefront-theme';
import { MAX_CHARS } from './conversation';
import type { AskResult } from './server/actions/ask';

type Question = { data: { messages: Array<{ role: string; text: string }> } };
const ask = vi.fn<(question: Question) => Promise<AskResult>>();
vi.mock('@tanstack/react-start', () => ({ useServerFn: <T>(fn: T) => fn }));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ invalidate: async () => undefined }),
  useRouterState: ({ select }: { select: (state: { location: { search: object } }) => unknown }) => select({ location: { search: {} } }),
}));
vi.mock('./server/actions/ask', () => ({ askShop: (question: Question) => ask(question) }));
vi.mock('./server/actions/cart', () => ({ addItem: Object.assign(async () => undefined, { url: '/_server/add-item' }) }));

type Product = AssistantReply['products'][number];
type Element = ReactElement<Record<string, unknown>>;

let theme: typeof import('@weldsuite/storefront-theme');
let AskPage: () => ReactElement;

function shopInfo(): ShopInfo {
  return {
    name: 'Test shop',
    locale: 'en',
    intlLocale: theme.intlLocale('en'),
    strings: theme.t('en'),
    channel: { id: 'ch_1', name: 'Test shop', audience: 'b2c', currency: 'EUR', pricesIncludeTax: true, guestCheckout: true, paymentMethods: ['mollie'], assistant: true },
    theme: theme.presetSettings('classic'),
    menus: {},
    access: 'public',
    signedIn: false,
    showPrices: true,
    cartCount: 0,
    path: '/ask',
    preview: false,
    formsPortalUrl: null,
    resolveLink: () => '/',
    legalPaths: { terms: null, privacy: null, withdrawal: null },
  };
}

/** The elements the page itself put in its tree, outermost first. */
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => elements(child));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

/** Draws the page, with `typed` in its field. */
function draw(typed = '') {
  let page: Element[] = [];
  const only = (type: string) => {
    const [first, ...others] = page.filter((element) => element.type === type);
    if (!first || others.length > 0) throw new Error(`expected one ${type}`);
    return first;
  };
  function Page() {
    const tree = AskPage();
    page = elements(tree);
    const field = only('input');
    if (field.props.value !== typed) (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: typed } });
    return tree;
  }
  const Shop = () => theme.ShopProvider({ shop: shopInfo(), data: {}, slots: {}, children: createElement(Page) });
  const html = renderToStaticMarkup(createElement(Shop));
  const suggestions = page.filter((element) => element.type === 'button' && element.props.type === 'button');
  return {
    html,
    suggestions: suggestions.map((element) => element.props.children),
    press: (suggestion: string) => {
      const button = suggestions.find((element) => element.props.children === suggestion);
      if (!button) throw new Error(`no suggestion "${suggestion}"`);
      (button.props.onClick as () => void)();
    },
    submit: () => {
      const preventDefault = vi.fn();
      (only('form').props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
    },
  };
}

const s = () => theme.t('en').ask;
const answered = () => vi.waitFor(() => expect(draw().html).not.toContain(s().thinking));

async function asked(question: string, result: AskResult) {
  ask.mockResolvedValueOnce(result);
  draw(question).submit();
  await answered();
  return draw();
}

function reply(overrides: Partial<AssistantReply> = {}): AskResult {
  return { ok: true, answer: { reply: '', products: [], suggestions: [], ...overrides } };
}

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    slug: 'blue-bowl',
    name: 'Blue bowl',
    description: null,
    featuredImageUrl: null,
    images: [],
    currency: 'EUR',
    price: '12.50',
    compareAtPrice: null,
    options: [],
    variants: [],
    available: true,
    categories: [],
    reason: 'Made by hand',
    ...overrides,
  };
}
const variant: Product['variants'][number] = { id: 'var_1' } as Product['variants'][number];

beforeEach(async () => {
  // A new tab: the page and the theme afresh, without a conversation.
  vi.resetModules();
  ask.mockReset();
  theme = await import('@weldsuite/storefront-theme');
  ({ AskPage } = await import('../components/ask-page'));
});

describe('/ask before the first question', () => {
  it('says what it is for and that an AI answers, and offers examples', () => {
    const page = draw();
    expect(page.html).toContain(s().intro);
    expect(page.html).toContain(s().note);
    expect(page.suggestions).toEqual(Object.values(s().examples));
  });

  it('is an ordinary search without page script', () => {
    expect(draw().html).toMatch(/<form[^>]* action="\/search" method="get"[^>]*>.*<input[^>]* name="q"/);
  });
});

describe('asking', () => {
  it('sends what was typed, shows it at once, and waits for the answer', async () => {
    let finish: (result: AskResult) => void = () => undefined;
    ask.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    draw('  A gift for my aunt ').submit();
    expect(ask.mock.calls).toEqual([[{ data: { messages: [{ role: 'user', text: 'A gift for my aunt' }] } }]]);

    const waiting = draw('And cheaper?');
    expect(waiting.html).toContain('A gift for my aunt');
    expect(waiting.html).toContain(s().thinking);
    expect(waiting.html).toContain('aria-busy="true"');
    expect(waiting.html).not.toContain(s().intro);
    expect(waiting.suggestions).toEqual([]);
    // One question at a time.
    waiting.submit();
    expect(ask).toHaveBeenCalledTimes(1);

    finish(reply({ reply: 'This bowl.' }));
    await answered();
    expect(draw().html).toContain('This bowl.');
    expect(draw().html).not.toContain('aria-busy');
  });

  it('sends nothing without words', () => {
    draw('   ').submit();
    expect(ask).not.toHaveBeenCalled();
    expect(draw().html).toContain(s().intro);
  });

  it('cuts a question that is too long', async () => {
    await asked('a'.repeat(MAX_CHARS + 50), reply({ reply: 'Yes' }));
    expect(ask.mock.calls[0]?.[0].data.messages).toEqual([{ role: 'user', text: 'a'.repeat(MAX_CHARS) }]);
  });

  it('goes on with a suggestion of the answer, and sends the conversation along', async () => {
    const page = await asked('A bowl?', reply({ reply: 'The blue one.', suggestions: ['Something cheaper?', 'In red?'] }));
    expect(page.suggestions).toEqual(['Something cheaper?', 'In red?']);

    ask.mockResolvedValueOnce(reply({ reply: 'The small one.' }));
    page.press('In red?');
    await answered();
    expect(ask.mock.calls[1]?.[0].data.messages).toEqual([
      { role: 'user', text: 'A bowl?' },
      { role: 'assistant', text: 'The blue one.' },
      { role: 'user', text: 'In red?' },
    ]);
    const after = draw();
    expect(after.html).toContain('The blue one.');
    expect(after.html).toContain('The small one.');
    expect(after.suggestions).toEqual([]);
  });

  it('shows what went wrong, and takes the next question', async () => {
    const refused = await asked('A bowl?', { ok: false, message: 'Too many questions, wait a moment.' });
    expect(refused.html).toContain('<p class="shop-alert">Too many questions, wait a moment.</p>');

    ask.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    draw('A mug?').submit();
    await answered();
    expect(draw().html).toContain(theme.errorMessage(theme.t('en'), 'NETWORK_ERROR'));

    const page = await asked('A plate?', reply({ reply: 'This plate.' }));
    expect(page.html).toContain('This plate.');
    // What failed is not part of the conversation.
    expect(ask.mock.calls[2]?.[0].data.messages).toEqual([{ role: 'user', text: 'A plate?' }]);
  });
});

describe('the answer', () => {
  it('says so when there is nothing to answer with', async () => {
    expect((await asked('The weather?', reply())).html).toContain(s().none);
  });

  it('puts a product in the cart from the page, and comes back to it', async () => {
    const { html } = await asked('A bowl?', reply({ products: [product()] }));
    expect(html).toContain('href="/products/blue-bowl"');
    expect(html).toContain('Made by hand');
    expect(html).toContain('12.50');
    expect(html).toContain('action="/_server/add-item"');
    expect(html).toContain('<input type="hidden" name="back" value="/ask"/>');
    expect(html).toContain('<input type="hidden" name="productId" value="prod_1"/>');
    expect(html).toContain('<input type="hidden" name="quantity" value="1"/>');
    expect(html).toContain('Add Blue bowl to your cart');
    expect(html).not.toContain(s().none);
  });

  it("links a product with variants to its own page, to choose there", async () => {
    const { html } = await asked('A shirt?', reply({ products: [product({ name: 'Shirt', slug: 'shirt', variants: [variant] })] }));
    expect(html).toMatch(/<a href="\/products\/shirt"[^>]*>(?:(?!<\/a>).)*Choose Shirt/);
    expect(html).not.toContain('name="productId"');
  });

  it('says a product is sold out, with nothing to press', async () => {
    const { html } = await asked('A shirt?', reply({ products: [product({ available: false, variants: [variant], reason: '' })] }));
    expect(html).toContain(theme.t('en').product.soldOut);
    expect(html).not.toContain('name="productId"');
    expect(html).not.toContain('Choose Blue bowl');
  });

  it('shows the main picture, or else the first one, or none', async () => {
    const images = [{ url: 'https://cdn.example.com/first.jpg' } as Product['images'][number]];
    const { html } = await asked(
      'Bowls?',
      reply({
        products: [
          product({ id: 'prod_1', featuredImageUrl: 'https://cdn.example.com/main.jpg', images }),
          product({ id: 'prod_2', images }),
          product({ id: 'prod_3' }),
        ],
      }),
    );
    expect([...html.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1])).toEqual([
      'https://cdn.example.com/main.jpg',
      'https://cdn.example.com/first.jpg',
    ]);
  });
});
