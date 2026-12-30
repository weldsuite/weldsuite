import { describe, expect, it } from 'vitest';
import { createStashAssistantApi } from './stash-assistant';
import { RESPONSE, recordingApi, type DomainCase } from './recording-api.test-helper';

const base = '/stash-assistant';
/** A question's id carries characters that mean something in a path. */
const QUESTION = 'count:prod_1/loc 2';
const QUESTION_PATH = 'count%3Aprod_1%2Floc%202';

const CASES: DomainCase<ReturnType<typeof createStashAssistantApi>>[] = [
  { name: 'today', call: (c) => c.today(), expected: { method: 'GET', path: `${base}/today` } },
  { name: 'settings', call: (c) => c.settings(), expected: { method: 'GET', path: `${base}/settings` } },
  {
    name: 'updateSettings',
    call: (c) => c.updateSettings({ tasks: { smallCounts: 'auto' }, limits: { countValue: 25 } }),
    expected: { method: 'PATCH', path: `${base}/settings`, body: { tasks: { smallCounts: 'auto' }, limits: { countValue: 25 } } },
  },
  { name: 'questions', call: (c) => c.questions(), expected: { method: 'GET', path: `${base}/questions` } },
  {
    name: 'answer, with the id made safe for a path',
    call: (c) => c.answer(QUESTION, { how: 'write_off', note: 'Broken' }),
    expected: { method: 'POST', path: `${base}/questions/${QUESTION_PATH}/answer`, body: { how: 'write_off', note: 'Broken' } },
  },
  {
    name: 'read, with the id made safe for a path',
    call: (c) => c.read(QUESTION, { text: 'they fell', locale: 'en' }),
    expected: { method: 'POST', path: `${base}/questions/${QUESTION_PATH}/read`, body: { text: 'they fell', locale: 'en' } },
  },
  {
    name: 'message, with the id made safe for a path',
    call: (c) => c.message(QUESTION, { to: 'supplier' }),
    expected: { method: 'POST', path: `${base}/questions/${QUESTION_PATH}/message`, body: { to: 'supplier' } },
  },
  { name: 'done from the newest', call: (c) => c.done(), expected: { method: 'GET', path: `${base}/done` } },
  {
    name: 'done before a moment',
    call: (c) => c.done({ before: '2026-12-01T10:00:00Z', limit: 20 }),
    expected: { method: 'GET', path: `${base}/done?before=2026-12-01T10%3A00%3A00Z&limit=20` },
  },
  { name: 'undo', call: (c) => c.undo('done_1'), expected: { method: 'POST', path: `${base}/done/done_1/undo`, body: {} } },
  { name: 'buying', call: (c) => c.buying(), expected: { method: 'GET', path: `${base}/buying` } },
  {
    name: 'chooseSupplier',
    call: (c) => c.chooseSupplier({ planId: 'plan_1', productSupplierId: 'ps_1' }),
    expected: { method: 'POST', path: `${base}/buying/choose-supplier`, body: { planId: 'plan_1', productSupplierId: 'ps_1' } },
  },
  {
    name: 'keepSupplier',
    call: (c) => c.keepSupplier({ planId: 'plan_1' }),
    expected: { method: 'POST', path: `${base}/buying/keep-supplier`, body: { planId: 'plan_1' } },
  },
  { name: 'stock without params', call: (c) => c.stock(), expected: { method: 'GET', path: `${base}/stock` } },
  {
    name: 'stock with filters, without the empty ones',
    call: (c) => c.stock({ view: 'needs', search: '', cursor: undefined, limit: 50 }),
    expected: { method: 'GET', path: `${base}/stock?view=needs&limit=50` },
  },
  { name: 'stockAhead of a product', call: (c) => c.stockAhead('prod_1', null), expected: { method: 'GET', path: `${base}/stock/prod_1` } },
  {
    name: 'stockAhead of a variant',
    call: (c) => c.stockAhead('prod_1', 'var_1'),
    expected: { method: 'GET', path: `${base}/stock/prod_1?variantId=var_1` },
  },
  { name: 'rounds', call: (c) => c.rounds(), expected: { method: 'GET', path: `${base}/rounds` } },
  { name: 'rounds of a warehouse', call: (c) => c.rounds('wh_1'), expected: { method: 'GET', path: `${base}/rounds?warehouseId=wh_1` } },
  {
    name: 'startRound',
    call: (c) => c.startRound({ orderIds: ['ord_1', 'ord_2'] }),
    expected: { method: 'POST', path: `${base}/rounds`, body: { orderIds: ['ord_1', 'ord_2'] } },
  },
  { name: 'round', call: (c) => c.round('rnd_1'), expected: { method: 'GET', path: `${base}/rounds/rnd_1` } },
  { name: 'cancelRound', call: (c) => c.cancelRound('rnd_1'), expected: { method: 'POST', path: `${base}/rounds/rnd_1/cancel`, body: {} } },
  { name: 'finishRound', call: (c) => c.finishRound('rnd_1'), expected: { method: 'POST', path: `${base}/rounds/rnd_1/finish`, body: {} } },
  { name: 'packingQueue', call: (c) => c.packingQueue(), expected: { method: 'GET', path: `${base}/packing` } },
  { name: 'packing', call: (c) => c.packing('pl_1'), expected: { method: 'GET', path: `${base}/packing/pl_1` } },
  { name: 'warehouse', call: (c) => c.warehouse(), expected: { method: 'GET', path: `${base}/warehouse` } },
  { name: 'warehouse by id', call: (c) => c.warehouse('wh_1'), expected: { method: 'GET', path: `${base}/warehouse?warehouseId=wh_1` } },
  {
    name: 'answerMove, with the id made safe for a path',
    call: (c) => c.answerMove('prod_1:loc_1/loc_2', { how: 'moved' }),
    expected: { method: 'POST', path: `${base}/warehouse/moves/prod_1%3Aloc_1%2Floc_2`, body: { how: 'moved' } },
  },
  { name: 'countIdeas', call: (c) => c.countIdeas(), expected: { method: 'GET', path: `${base}/counts` } },
  { name: 'countIdeas of a warehouse', call: (c) => c.countIdeas('wh_1'), expected: { method: 'GET', path: `${base}/counts?warehouseId=wh_1` } },
  {
    name: 'startCount',
    call: (c) => c.startCount({ locationIds: ['loc_1'] }),
    expected: { method: 'POST', path: `${base}/counts`, body: { locationIds: ['loc_1'] } },
  },
  { name: 'count', call: (c) => c.count('cnt_1'), expected: { method: 'GET', path: `${base}/counts/cnt_1` } },
  {
    name: 'countLine',
    call: (c) => c.countLine('cnt_1', 'line_1', { counted: 0 }),
    expected: { method: 'POST', path: `${base}/counts/cnt_1/lines/line_1`, body: { counted: 0 } },
  },
  {
    name: 'readSlip',
    call: (c) => c.readSlip({ mime: 'image/png', data: 'AAAA', purchaseOrderId: 'po_1' }),
    expected: { method: 'POST', path: `${base}/receiving/read`, body: { mime: 'image/png', data: 'AAAA', purchaseOrderId: 'po_1' } },
  },
  {
    name: 'ask',
    call: (c) => c.ask({ analysis: 'ran_out', locale: 'nl' }),
    expected: { method: 'POST', path: `${base}/ask`, body: { analysis: 'ran_out', locale: 'nl' } },
  },
];

describe('createStashAssistantApi', () => {
  it.each(CASES)('$name', async ({ call, expected }) => {
    const { api, calls } = recordingApi();
    await expect(call(createStashAssistantApi(api))).resolves.toBe(RESPONSE);
    expect(calls).toEqual([expected]);
  });
});
