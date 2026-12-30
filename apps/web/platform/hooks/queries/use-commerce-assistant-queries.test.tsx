import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  today: vi.fn(),
  settings: vi.fn(),
  updateSettings: vi.fn(),
  orders: vi.fn(),
  orderCounts: vi.fn(),
  questions: vi.fn(),
  answer: vi.fn(),
  read: vi.fn(),
  message: vi.fn(),
  done: vi.fn(),
  undo: vi.fn(),
  orderIdea: vi.fn(),
  changeOrderIdea: vi.fn(),
  newProducts: vi.fn(),
  newProductBatches: vi.fn(),
  newProductBatch: vi.fn(),
  answerNewProduct: vi.fn(),
  rewriteProduct: vi.fn(),
  products: vi.fn(),
  productSummary: vi.fn(),
  writeText: vi.fn(),
  offers: vi.fn(),
  offer: vi.fn(),
  startOffer: vi.fn(),
  dismissOffer: vi.fn(),
  storeIdea: vi.fn(),
  ask: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ commerceAssistant: api }) }));

import { setRuntimeConfig } from '@/lib/runtime-config';
import {
  commerceAssistantKeys,
  isCommerceAiAvailable,
  useAnswerNewProduct,
  useAnswerOrderQuestion,
  useChangeOrderIdea,
  useCommerceAnswer,
  useCommerceAssistantSettings,
  useCommerceDone,
  useCommerceToday,
  useCreateNewProducts,
  useCustomerMessage,
  useDismissOffer,
  useNewProductBatch,
  useNewProductBatches,
  useOfferIdea,
  useOfferIdeas,
  useOrderIdea,
  useOrderNowCounts,
  useOrderQuestions,
  useOrdersNow,
  useProductHelpSummary,
  useProductsHelp,
  useReadOrderAnswer,
  useRewriteProduct,
  useStartOffer,
  useStoreIdea,
  useUndoCommerceDone,
  useUpdateCommerceAssistantSettings,
  useWriteProductText,
} from './use-commerce-assistant-queries';
import { commerceKeys } from './use-commerce-queries';

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** What the screens hold; a mutation marks the ones it changed as stale. */
const HELD: Record<string, QueryKey> = {
  today: commerceAssistantKeys.today(),
  settings: commerceAssistantKeys.settings(),
  orders: commerceAssistantKeys.orders({ view: 'open' }),
  orderCounts: commerceAssistantKeys.orderCounts(),
  questions: commerceAssistantKeys.questions(),
  done: commerceAssistantKeys.done(),
  batches: commerceAssistantKeys.batches(),
  products: commerceAssistantKeys.products({}),
  offers: commerceAssistantKeys.offers(),
  weldcommerce: [...commerceKeys.all, 'orders'],
  otherApp: ['weldstash', 'inventory'],
};
const EVERYTHING_OF_COMMERCE = Object.keys(HELD).filter((name) => name !== 'otherApp');

function holdEverything() {
  for (const key of Object.values(HELD)) client.setQueryData(key, 'held');
}
const stale = () => Object.keys(HELD).filter((name) => client.getQueryState(HELD[name]!)?.isInvalidated);

/** What a table of hooks with different answers has in common. */
interface Read {
  isSuccess: boolean;
  fetchStatus: string;
  data: unknown;
}
interface PagedRead extends Read {
  hasNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
}

async function mutate<V, D>(useHook: () => { mutateAsync: (variables: V) => Promise<D> }, variables: V): Promise<D> {
  const { result } = renderHook(useHook, { wrapper });
  return act(() => result.current.mutateAsync(variables));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(() => setRuntimeConfig(null));

describe('isCommerceAiAvailable', () => {
  it("follows the install's list of what it lacks", () => {
    expect(isCommerceAiAvailable()).toBe(true);
    setRuntimeConfig({ backend: 'rust', edition: 'selfhost', modules: ['core', 'commerce'], unavailableFeatures: ['commerce-assistant-ai'] });
    expect(isCommerceAiAvailable()).toBe(false);
  });
});

describe('reads', () => {
  it.each([
    { name: 'today', use: () => useCommerceToday(), method: api.today, args: [], key: commerceAssistantKeys.today() },
    { name: 'the settings', use: () => useCommerceAssistantSettings(), method: api.settings, args: [], key: commerceAssistantKeys.settings() },
    { name: 'how many orders wait', use: () => useOrderNowCounts(), method: api.orderCounts, args: [], key: commerceAssistantKeys.orderCounts() },
    { name: 'the questions', use: () => useOrderQuestions(), method: api.questions, args: [], key: commerceAssistantKeys.questions() },
    { name: 'the lists of new products', use: () => useNewProductBatches(), method: api.newProductBatches, args: [], key: commerceAssistantKeys.batches() },
    { name: 'one list of new products', use: () => useNewProductBatch('b_1'), method: api.newProductBatch, args: ['b_1'], key: commerceAssistantKeys.batch('b_1') },
    { name: 'what would help the products', use: () => useProductHelpSummary(), method: api.productSummary, args: [], key: commerceAssistantKeys.productSummary() },
    { name: 'the offers', use: () => useOfferIdeas(), method: api.offers, args: [], key: commerceAssistantKeys.offers() },
    { name: 'one offer', use: () => useOfferIdea('o_1'), method: api.offer, args: ['o_1'], key: commerceAssistantKeys.offer('o_1') },
    {
      name: 'an answer about the shop',
      use: () => useCommerceAnswer({ analysis: 'margins' }),
      method: api.ask,
      args: [{ analysis: 'margins' }],
      key: commerceAssistantKeys.answer({ analysis: 'margins' }),
    },
  ])('asks for $name and keeps the answer under its own key', async ({ use, method, args, key }) => {
    const answer = { answer: 'from the server' };
    method.mockResolvedValue({ data: answer });
    const { result } = renderHook<Read, unknown>(use, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(method.mock.calls).toEqual([args]);
    expect(result.current.data).toEqual(answer);
    expect(client.getQueryData(key)).toEqual(answer);
  });

  it.each([
    { name: 'the settings when they are switched off', use: () => useCommerceAssistantSettings(false), method: api.settings },
    { name: 'the orders when they are switched off', use: () => useOrdersNow({ view: 'open' }, false), method: api.orders },
    { name: 'how many wait when it is switched off', use: () => useOrderNowCounts(false), method: api.orderCounts },
    { name: 'the questions when they are switched off', use: () => useOrderQuestions(false), method: api.questions },
    { name: 'what was done when it is switched off', use: () => useCommerceDone(false), method: api.done },
    { name: 'the lists when they are switched off', use: () => useNewProductBatches(false), method: api.newProductBatches },
    { name: 'a list without one', use: () => useNewProductBatch(undefined), method: api.newProductBatch },
    { name: 'the offers when they are switched off', use: () => useOfferIdeas(false), method: api.offers },
    { name: 'an offer without one', use: () => useOfferIdea(null), method: api.offer },
    { name: 'an answer without a question', use: () => useCommerceAnswer(null), method: api.ask },
  ])('does not ask for $name', ({ use, method }) => {
    const { result } = renderHook<Read, unknown>(use, { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(method).not.toHaveBeenCalled();
  });
});

describe('useCommerceAnswer', () => {
  it('asks the same question once, also after coming back to it', async () => {
    api.ask.mockResolvedValue({ data: { finding: 'lower' } });
    const first = renderHook(() => useCommerceAnswer({ question: 'How was last week?' }), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();
    const again = renderHook(() => useCommerceAnswer({ question: 'How was last week?' }), { wrapper });
    expect(again.result.current.data).toEqual({ finding: 'lower' });
    expect(api.ask).toHaveBeenCalledTimes(1);
  });

  it('does not try a failed question again by itself: every try costs', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: 2, retryDelay: 0 } } });
    api.ask.mockRejectedValue(new Error('no credits'));
    const { result } = renderHook(() => useCommerceAnswer({ question: 'Why?' }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.ask).toHaveBeenCalledTimes(1);
  });
});

describe('the paged lists', () => {
  it.each([
    { name: 'orders', use: () => useOrdersNow({ view: 'waiting', search: 'Acme' }), method: api.orders, params: { view: 'waiting', search: 'Acme' } },
    { name: 'products', use: () => useProductsHelp({ view: 'better' }), method: api.products, params: { view: 'better' } },
  ])('sends the filters of the $name, and the cursor from the second page on', async ({ use, method, params }) => {
    method
      .mockResolvedValueOnce({ data: [{ id: '1' }], pagination: { totalCount: 2, hasMore: true, cursor: 'c2' } })
      .mockResolvedValueOnce({ data: [{ id: '2' }], pagination: { totalCount: 2, hasMore: false, cursor: 'c3' } });
    const { result } = renderHook<PagedRead, unknown>(use, { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(method.mock.calls).toEqual([[{ ...params, cursor: undefined }], [{ ...params, cursor: 'c2' }]]);
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it.each([
    { name: 'orders', use: () => useOrdersNow({}), method: api.orders },
    { name: 'products', use: () => useProductsHelp({}), method: api.products },
  ])('stops the $name when there should be more but no cursor came', async ({ use, method }) => {
    method.mockResolvedValue({ data: [], pagination: { totalCount: 2, hasMore: true, cursor: null } });
    const { result } = renderHook<PagedRead, unknown>(use, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('goes on with what was done before the oldest row shown', async () => {
    api.done
      .mockResolvedValueOnce({ data: { items: [{ id: 'act_3', at: '2026-12-03T09:00:00Z' }, { id: 'act_2', at: '2026-12-02T09:00:00Z' }], hasMore: true, sinceYesterday: 1 } })
      .mockResolvedValueOnce({ data: { items: [{ id: 'act_1', at: '2026-12-01T09:00:00Z' }], hasMore: false, sinceYesterday: 1 } });
    const { result } = renderHook(() => useCommerceDone(), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.done.mock.calls).toEqual([[{ before: undefined }], [{ before: 'act_2' }]]);
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });
});

describe('what changes the shop', () => {
  const offer = { percent: 20, until: '2027-01-31' };
  it.each([
    {
      name: 'answering a question',
      run: () => mutate(useAnswerOrderQuestion, { id: 'q_1', input: { how: 'approve' } }),
      method: api.answer,
      args: ['q_1', { how: 'approve' }],
    },
    { name: 'taking something back', run: () => mutate(useUndoCommerceDone, 'done_1'), method: api.undo, args: ['done_1'] },
    {
      name: 'answering a new product',
      run: () => mutate(useAnswerNewProduct, { batchId: 'b_1', productId: 'prod_1', how: 'publish' }),
      method: api.answerNewProduct,
      args: ['b_1', 'prod_1', { how: 'publish' }],
    },
    {
      name: 'rewriting a new product',
      run: () => mutate(useRewriteProduct, { batchId: 'b_1', productId: 'prod_1', text: 'shorter', locale: 'nl' }),
      method: api.rewriteProduct,
      args: ['b_1', 'prod_1', { text: 'shorter', locale: 'nl' }],
    },
    { name: 'starting an offer', run: () => mutate(useStartOffer, { id: 'o_1', input: offer }), method: api.startOffer, args: ['o_1', offer] },
    { name: 'putting an offer away', run: () => mutate(useDismissOffer, 'o_1'), method: api.dismissOffer, args: ['o_1'] },
  ])('$name refreshes all of WeldCommerce, not other apps', async ({ run, method, args }) => {
    holdEverything();
    method.mockResolvedValue({ data: { id: 'answered' } });
    await expect(run()).resolves.toEqual({ id: 'answered' });
    expect(method.mock.calls).toEqual([args]);
    expect(stale()).toEqual(EVERYTHING_OF_COMMERCE);
  });

  it('refreshes nothing when an answer failed', async () => {
    holdEverything();
    api.answer.mockRejectedValue(new Error('no'));
    await expect(mutate(useAnswerOrderQuestion, { id: 'q_1', input: { how: 'reject' } })).rejects.toThrow('no');
    expect(stale()).toEqual([]);
  });

  it('refreshes after a failed undo too: it may have been taken back already', async () => {
    holdEverything();
    api.undo.mockRejectedValue(new Error('gone'));
    await expect(mutate(useUndoCommerceDone, 'done_1')).rejects.toThrow('gone');
    expect(stale()).toEqual(EVERYTHING_OF_COMMERCE);
  });

  it('opens the new list of products with what came back, and refreshes the rest', async () => {
    holdEverything();
    const batch = { id: 'b_9', source: 'prices.pdf', products: [] };
    api.newProducts.mockResolvedValue({ data: batch });
    await expect(mutate(useCreateNewProducts, { text: 'Bowl 9.00' })).resolves.toEqual(batch);
    expect(api.newProducts.mock.calls).toEqual([[{ text: 'Bowl 9.00' }]]);
    expect(client.getQueryData(commerceAssistantKeys.batch('b_9'))).toEqual(batch);
    expect(stale()).toEqual(EVERYTHING_OF_COMMERCE);
  });

  it('shows the saved settings at once, and asks again whose questions there are', async () => {
    holdEverything();
    const saved = { fallbackDays: 5 };
    api.updateSettings.mockResolvedValue({ data: saved });
    await mutate(useUpdateCommerceAssistantSettings, { fallbackDays: 5 });
    expect(api.updateSettings.mock.calls).toEqual([[{ fallbackDays: 5 }]]);
    expect(client.getQueryData(commerceAssistantKeys.settings())).toEqual(saved);
    expect(stale().sort()).toEqual(['questions', 'today']);
  });
});

describe('what only reads or writes words', () => {
  const change = { text: '10% off', lines: [] };
  it.each([
    {
      name: 'reading an answer',
      run: () => mutate(useReadOrderAnswer, { id: 'q_1', text: 'fine by me', locale: 'en' }),
      method: api.read,
      args: ['q_1', { text: 'fine by me', locale: 'en' }],
    },
    { name: 'a message to the customer', run: () => mutate(useCustomerMessage, { id: 'q_1', locale: 'fr' }), method: api.message, args: ['q_1', { locale: 'fr' }] },
    { name: 'an order from an email', run: () => mutate(useOrderIdea, { text: '3 bowls' }), method: api.orderIdea, args: [{ text: '3 bowls' }] },
    { name: 'a change to that order', run: () => mutate(useChangeOrderIdea, change), method: api.changeOrderIdea, args: [change] },
    { name: 'a product text', run: () => mutate(useWriteProductText, { productId: 'prod_1' }), method: api.writeText, args: [{ productId: 'prod_1' }] },
    {
      name: 'changes to the store',
      run: () => mutate(useStoreIdea, { siteId: 'sfs_1', input: { text: 'warmer' } }),
      method: api.storeIdea,
      args: ['sfs_1', { text: 'warmer' }],
    },
  ])('$name gives the answer and refreshes nothing', async ({ run, method, args }) => {
    holdEverything();
    method.mockResolvedValue({ data: { reply: 'an answer' } });
    await expect(run()).resolves.toEqual({ reply: 'an answer' });
    expect(method.mock.calls).toEqual([args]);
    expect(stale()).toEqual([]);
  });
});
