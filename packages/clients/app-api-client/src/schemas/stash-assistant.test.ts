import { describe, expect, it } from 'vitest';
import {
  STASH_ANALYSES,
  STASH_ANSWERS,
  answerMoveSchema,
  answerStashQuestionSchema,
  chooseSupplierSchema,
  countLineSchema,
  keepSupplierSchema,
  messageDraftSchema,
  readSlipSchema,
  startCountSchema,
  startRoundSchema,
  updateStashAssistantSettingsSchema,
} from './stash-assistant';

const ID_TOO_LONG = 'x'.repeat(31);

describe('updateStashAssistantSettingsSchema', () => {
  it('takes one setting at a time', () => {
    expect(updateStashAssistantSettingsSchema.parse({ tasks: { oldestFirst: 'auto' } })).toEqual({ tasks: { oldestFirst: 'auto' } });
    expect(updateStashAssistantSettingsSchema.parse({ people: { buying: ['user_1'] } })).toEqual({ people: { buying: ['user_1'] } });
    expect(updateStashAssistantSettingsSchema.parse({ limits: { countValue: 1000 }, fallbackDays: 0 })).toEqual({
      limits: { countValue: 1000 },
      fallbackDays: 0,
    });
  });

  it.each([
    ['a task it does not have', { tasks: { paymentLinks: 'auto' } }],
    ['a mode it does not have', { tasks: { smallCounts: 'off' } }],
    ['a negative limit', { limits: { countValue: -1 } }],
    ['a limit over 1000', { limits: { countValue: 1001 } }],
    ['an area it does not have', { people: { shop: ['user_1'] } }],
    ['more than twenty people', { people: { stock: Array.from({ length: 21 }, (_, i) => `user_${i}`) } }],
    ['half a day', { fallbackDays: 1.5 }],
    ['more than thirty days', { fallbackDays: 31 }],
  ])('refuses %s', (_name, input) => {
    expect(updateStashAssistantSettingsSchema.safeParse(input).success).toBe(false);
  });
});

describe('answerStashQuestionSchema', () => {
  it('takes every answer', () => {
    for (const how of STASH_ANSWERS) expect(answerStashQuestionSchema.parse({ how })).toEqual({ how });
  });

  it('takes a new date, and a limit to remember', () => {
    expect(answerStashQuestionSchema.parse({ how: 'new_date', date: '2027-01-15' }).date).toBe('2027-01-15');
    expect(answerStashQuestionSchema.parse({ how: 'write_off', remember: true, countValue: 25 })).toEqual({
      how: 'write_off',
      remember: true,
      countValue: 25,
    });
  });

  it.each([
    ['no answer', {}],
    ["another app's answer", { how: 'approve' }],
    ['a date as people write it', { how: 'new_date', date: '15-01-2027' }],
    ['a date with a time', { how: 'new_date', date: '2027-01-15T10:00:00Z' }],
    ['a note over 500 characters', { how: 'write_off', note: 'a'.repeat(501) }],
    ['a limit over 1000', { how: 'write_off', countValue: 1001 }],
  ])('refuses %s', (_name, input) => {
    expect(answerStashQuestionSchema.safeParse(input).success).toBe(false);
  });
});

describe('messageDraftSchema', () => {
  it('writes to the customer, the carrier or the supplier only', () => {
    for (const to of ['customer', 'carrier', 'supplier']) expect(messageDraftSchema.safeParse({ to, locale: 'nl' }).success).toBe(true);
    expect(messageDraftSchema.safeParse({ to: 'someone@example.com' }).success).toBe(false);
  });
});

describe('the buying schemas', () => {
  it('need the plan, and a supplier to change to', () => {
    expect(chooseSupplierSchema.safeParse({ planId: 'plan_1', productSupplierId: 'ps_1' }).success).toBe(true);
    expect(chooseSupplierSchema.safeParse({ planId: 'plan_1' }).success).toBe(false);
    expect(chooseSupplierSchema.safeParse({ planId: '', productSupplierId: 'ps_1' }).success).toBe(false);
    expect(keepSupplierSchema.safeParse({ planId: 'plan_1' }).success).toBe(true);
    expect(keepSupplierSchema.safeParse({ planId: ID_TOO_LONG }).success).toBe(false);
  });
});

describe('startRoundSchema', () => {
  it('takes one to twenty orders', () => {
    const orders = (count: number) => ({ orderIds: Array.from({ length: count }, (_, i) => `ord_${i}`) });
    expect(startRoundSchema.safeParse(orders(1)).success).toBe(true);
    expect(startRoundSchema.safeParse({ ...orders(20), warehouseId: 'wh_1' }).success).toBe(true);
    expect(startRoundSchema.safeParse(orders(0)).success).toBe(false);
    expect(startRoundSchema.safeParse(orders(21)).success).toBe(false);
    expect(startRoundSchema.safeParse({ orderIds: [''] }).success).toBe(false);
  });
});

describe('answerMoveSchema', () => {
  it('takes moved or leave', () => {
    expect(answerMoveSchema.safeParse({ how: 'moved' }).success).toBe(true);
    expect(answerMoveSchema.safeParse({ how: 'leave' }).success).toBe(true);
    expect(answerMoveSchema.safeParse({ how: 'wait' }).success).toBe(false);
  });
});

describe('the counting schemas', () => {
  it('start a count of anything, up to fifty bins or products', () => {
    expect(startCountSchema.parse({})).toEqual({});
    expect(startCountSchema.safeParse({ locationIds: ['loc_1'], productIds: ['prod_1'] }).success).toBe(true);
    expect(startCountSchema.safeParse({ locationIds: Array.from({ length: 51 }, () => 'loc_1') }).success).toBe(false);
  });

  it('take a whole number that was counted, none included', () => {
    expect(countLineSchema.parse({ counted: 0 })).toEqual({ counted: 0 });
    for (const counted of [-1, 2.5, 1_000_001, '3']) expect(countLineSchema.safeParse({ counted }).success).toBe(false);
  });
});

describe('readSlipSchema', () => {
  it('needs a file and its type; the order is optional', () => {
    expect(readSlipSchema.safeParse({ mime: 'application/pdf', data: 'AAAA' }).success).toBe(true);
    expect(readSlipSchema.safeParse({ mime: 'application/pdf', data: '' }).success).toBe(false);
    expect(readSlipSchema.safeParse({ data: 'AAAA' }).success).toBe(false);
    expect(readSlipSchema.safeParse({ mime: 'image/png', data: 'AAAA', purchaseOrderId: ID_TOO_LONG }).success).toBe(false);
  });
});

describe('STASH_ANALYSES', () => {
  it('has names the ask route takes', () => {
    expect(new Set(STASH_ANALYSES).size).toBe(STASH_ANALYSES.length);
    expect(STASH_ANALYSES.every((analysis) => analysis.length <= 40)).toBe(true);
  });
});
