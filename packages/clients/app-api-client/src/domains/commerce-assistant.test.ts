import { describe, expect, it } from 'vitest';
import { createCommerceAssistantApi } from './commerce-assistant';
import { RESPONSE, recordingApi, type DomainCase } from './recording-api.test-helper';

const base = '/commerce-assistant';
/** A question's or an offer's id carries characters that mean something in a path. */
const ID = 'approval:ord 1/2';
const ID_PATH = 'approval%3Aord%201%2F2';

const CASES: DomainCase<ReturnType<typeof createCommerceAssistantApi>>[] = [
  { name: 'today', call: (c) => c.today(), expected: { method: 'GET', path: `${base}/today` } },
  { name: 'settings', call: (c) => c.settings(), expected: { method: 'GET', path: `${base}/settings` } },
  {
    name: 'updateSettings',
    call: (c) => c.updateSettings({ tasks: { paymentLinks: 'ask' } }),
    expected: { method: 'PATCH', path: `${base}/settings`, body: { tasks: { paymentLinks: 'ask' } } },
  },
  { name: 'orders without params', call: (c) => c.orders(), expected: { method: 'GET', path: `${base}/orders` } },
  {
    name: 'orders with filters, without the empty ones',
    call: (c) => c.orders({ view: 'waiting', search: '', cursor: 'c2', limit: 25 }),
    expected: { method: 'GET', path: `${base}/orders?view=waiting&cursor=c2&limit=25` },
  },
  { name: 'orderCounts', call: (c) => c.orderCounts(), expected: { method: 'GET', path: `${base}/orders/counts` } },
  { name: 'questions', call: (c) => c.questions(), expected: { method: 'GET', path: `${base}/questions` } },
  {
    name: 'answer, with the id made safe for a path',
    call: (c) => c.answer(ID, { how: 'raise_limit', amount: 5000 }),
    expected: { method: 'POST', path: `${base}/questions/${ID_PATH}/answer`, body: { how: 'raise_limit', amount: 5000 } },
  },
  {
    name: 'read, with the id made safe for a path',
    call: (c) => c.read(ID, { text: 'fine by me' }),
    expected: { method: 'POST', path: `${base}/questions/${ID_PATH}/read`, body: { text: 'fine by me' } },
  },
  {
    name: 'message in a language',
    call: (c) => c.message(ID, { locale: 'fr' }),
    expected: { method: 'POST', path: `${base}/questions/${ID_PATH}/message`, body: { locale: 'fr' } },
  },
  {
    name: 'message without a language sends an empty body',
    call: (c) => c.message('q_1'),
    expected: { method: 'POST', path: `${base}/questions/q_1/message`, body: {} },
  },
  { name: 'done from the newest', call: (c) => c.done(), expected: { method: 'GET', path: `${base}/done` } },
  {
    name: 'done before a moment',
    call: (c) => c.done({ before: '2026-12-01T10:00:00Z' }),
    expected: { method: 'GET', path: `${base}/done?before=2026-12-01T10%3A00%3A00Z` },
  },
  { name: 'undo', call: (c) => c.undo('done_1'), expected: { method: 'POST', path: `${base}/done/done_1/undo`, body: {} } },
  {
    name: 'orderIdea',
    call: (c) => c.orderIdea({ text: '3 bowls please', companyId: 'comp_1' }),
    expected: { method: 'POST', path: `${base}/order-ideas`, body: { text: '3 bowls please', companyId: 'comp_1' } },
  },
  {
    name: 'changeOrderIdea',
    call: (c) => c.changeOrderIdea({ text: '10% off', lines: [{ productId: 'prod_1', name: 'Bowl', quantity: 3, unitPrice: 9 }] }),
    expected: {
      method: 'POST',
      path: `${base}/order-ideas/change`,
      body: { text: '10% off', lines: [{ productId: 'prod_1', name: 'Bowl', quantity: 3, unitPrice: 9 }] },
    },
  },
  {
    name: 'newProducts',
    call: (c) => c.newProducts({ text: 'Bowl 9.00', supplierName: 'Clay' }),
    expected: { method: 'POST', path: `${base}/new-products`, body: { text: 'Bowl 9.00', supplierName: 'Clay' } },
  },
  { name: 'newProductBatches', call: (c) => c.newProductBatches(), expected: { method: 'GET', path: `${base}/new-products` } },
  { name: 'newProductBatch', call: (c) => c.newProductBatch('b_1'), expected: { method: 'GET', path: `${base}/new-products/b_1` } },
  {
    name: 'answerNewProduct',
    call: (c) => c.answerNewProduct('b_1', 'prod_1', { how: 'publish' }),
    expected: { method: 'POST', path: `${base}/new-products/b_1/prod_1`, body: { how: 'publish' } },
  },
  {
    name: 'rewriteProduct',
    call: (c) => c.rewriteProduct('b_1', 'prod_1', { text: 'shorter' }),
    expected: { method: 'POST', path: `${base}/new-products/b_1/prod_1/rewrite`, body: { text: 'shorter' } },
  },
  { name: 'products without params', call: (c) => c.products(), expected: { method: 'GET', path: `${base}/products` } },
  {
    name: 'products with filters',
    call: (c) => c.products({ view: 'better', search: 'blue bowl' }),
    expected: { method: 'GET', path: `${base}/products?view=better&search=blue+bowl` },
  },
  { name: 'productSummary', call: (c) => c.productSummary(), expected: { method: 'GET', path: `${base}/products/summary` } },
  {
    name: 'writeText',
    call: (c) => c.writeText({ productId: 'prod_1', wish: 'playful' }),
    expected: { method: 'POST', path: `${base}/products/write`, body: { productId: 'prod_1', wish: 'playful' } },
  },
  { name: 'offers', call: (c) => c.offers(), expected: { method: 'GET', path: `${base}/offers` } },
  { name: 'offer, with the id made safe for a path', call: (c) => c.offer(ID), expected: { method: 'GET', path: `${base}/offers/${ID_PATH}` } },
  {
    name: 'startOffer, with the id made safe for a path',
    call: (c) => c.startOffer(ID, { percent: 20, until: '2027-01-31' }),
    expected: { method: 'POST', path: `${base}/offers/${ID_PATH}/start`, body: { percent: 20, until: '2027-01-31' } },
  },
  {
    name: 'dismissOffer, with the id made safe for a path',
    call: (c) => c.dismissOffer(ID),
    expected: { method: 'POST', path: `${base}/offers/${ID_PATH}/dismiss`, body: {} },
  },
  {
    name: 'storeIdea',
    call: (c) => c.storeIdea('sfs_1', { text: 'a warmer header', template: 'home' }),
    expected: { method: 'POST', path: `${base}/store/sfs_1/ideas`, body: { text: 'a warmer header', template: 'home' } },
  },
  {
    name: 'ask',
    call: (c) => c.ask({ question: 'How was last week?' }),
    expected: { method: 'POST', path: `${base}/ask`, body: { question: 'How was last week?' } },
  },
];

describe('createCommerceAssistantApi', () => {
  it.each(CASES)('$name', async ({ call, expected }) => {
    const { api, calls } = recordingApi();
    await expect(call(createCommerceAssistantApi(api))).resolves.toBe(RESPONSE);
    expect(calls).toEqual([expected]);
  });
});
