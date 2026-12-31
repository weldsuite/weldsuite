import { describe, expect, it } from 'vitest';
import {
  ORDER_ANSWERS,
  answerNewProductSchema,
  answerOrderQuestionSchema,
  changeOrderIdeaSchema,
  orderIdeaSchema,
  productIdeaSchema,
  rewriteProductSchema,
  startOfferSchema,
  storeIdeaSchema,
  updateCommerceAssistantSettingsSchema,
  writeTextSchema,
} from './commerce-assistant';

const file = { name: 'order.pdf', mime: 'application/pdf', data: 'AAAA' };

describe('updateCommerceAssistantSettingsSchema', () => {
  it('takes one setting at a time', () => {
    expect(updateCommerceAssistantSettingsSchema.parse({ tasks: { goodCustomers: 'auto' } })).toEqual({ tasks: { goodCustomers: 'auto' } });
    expect(updateCommerceAssistantSettingsSchema.parse({ limits: { overLimit: 50 }, people: { shop: [] }, fallbackDays: 30 })).toEqual({
      limits: { overLimit: 50 },
      people: { shop: [] },
      fallbackDays: 30,
    });
  });

  it.each([
    ['a task it does not have', { tasks: { smallCounts: 'auto' } }],
    ['more than half over the limit', { limits: { overLimit: 51 } }],
    ['an area it does not have', { people: { buying: ['user_1'] } }],
    ['a negative number of days', { fallbackDays: -1 }],
  ])('refuses %s', (_name, input) => {
    expect(updateCommerceAssistantSettingsSchema.safeParse(input).success).toBe(false);
  });
});

describe('answerOrderQuestionSchema', () => {
  const address = { address1: 'Dorpsstraat 1', city: 'Utrecht', country: 'NL' };

  it('takes every answer', () => {
    for (const how of ORDER_ANSWERS) expect(answerOrderQuestionSchema.parse({ how })).toEqual({ how });
  });

  it('takes a corrected address, without the space around its lines', () => {
    const parsed = answerOrderQuestionSchema.parse({
      how: 'correct',
      address: { ...address, address1: ' Dorpsstraat 1 ', address2: null, postalCode: ' 3511 AA ' },
    });
    expect(parsed.address).toEqual({ ...address, address2: null, postalCode: '3511 AA' });
  });

  it.each([
    ["another app's answer", { how: 'write_off' }],
    ['a limit of nothing', { how: 'raise_limit', amount: 0 }],
    ['a country by its name', { how: 'correct', address: { ...address, country: 'Nederland' } }],
    ['an address without a street', { how: 'correct', address: { ...address, address1: '  ' } }],
    ['an address without a city', { how: 'correct', address: { ...address, city: '' } }],
    ['a comment over 500 characters', { how: 'reject', comment: 'a'.repeat(501) }],
  ])('refuses %s', (_name, input) => {
    expect(answerOrderQuestionSchema.safeParse(input).success).toBe(false);
  });
});

describe.each([
  { name: 'orderIdeaSchema', schema: orderIdeaSchema, max: 20_000, message: 'Paste the order or add a file' },
  { name: 'productIdeaSchema', schema: productIdeaSchema, max: 60_000, message: 'Paste the list or add a file' },
])('$name', ({ schema, max, message }) => {
  it('takes pasted text, a file, or both', () => {
    expect(schema.parse({ text: '  3 bowls  ' })).toEqual({ text: '3 bowls' });
    expect(schema.parse({ file })).toEqual({ file });
    expect(schema.parse({ text: '3 bowls', file, locale: 'nl' })).toEqual({ text: '3 bowls', file, locale: 'nl' });
  });

  it.each([
    ['nothing', {}],
    ['only spaces', { text: '   ' }],
  ])('refuses %s, and says what to add', (_name, input) => {
    const result = schema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([message]);
  });

  it('refuses an empty file and text that is too long', () => {
    expect(schema.safeParse({ file: { ...file, data: '' } }).success).toBe(false);
    expect(schema.safeParse({ text: 'a'.repeat(max) }).success).toBe(true);
    expect(schema.safeParse({ text: 'a'.repeat(max + 1) }).success).toBe(false);
  });
});

describe('changeOrderIdeaSchema', () => {
  const line = { productId: 'prod_1', variantId: null, name: 'Bowl', quantity: 1, unitPrice: 0 };

  it('takes the wish with the lines as they are, free ones included', () => {
    expect(changeOrderIdeaSchema.parse({ text: ' 10% off ', lines: [line] })).toEqual({ text: '10% off', lines: [line] });
    expect(changeOrderIdeaSchema.safeParse({ text: 'add a bowl', lines: [] }).success).toBe(true);
  });

  it.each([
    ['no wish', { text: ' ', lines: [line] }],
    ['a line of none', { text: 'x', lines: [{ ...line, quantity: 0 }] }],
    ['half a piece', { text: 'x', lines: [{ ...line, quantity: 0.5 }] }],
    ['a price below nothing', { text: 'x', lines: [{ ...line, unitPrice: -1 }] }],
    ['more than two hundred lines', { text: 'x', lines: Array.from({ length: 201 }, () => line) }],
  ])('refuses %s', (_name, input) => {
    expect(changeOrderIdeaSchema.safeParse(input).success).toBe(false);
  });
});

describe('the new product schemas', () => {
  it('publish, keep or drop a draft', () => {
    for (const how of ['publish', 'keep', 'drop']) expect(answerNewProductSchema.safeParse({ how }).success).toBe(true);
    expect(answerNewProductSchema.safeParse({ how: 'delete' }).success).toBe(false);
  });

  it('need words to rewrite a draft by', () => {
    expect(rewriteProductSchema.parse({ text: ' shorter ' })).toEqual({ text: 'shorter' });
    expect(rewriteProductSchema.safeParse({ text: '' }).success).toBe(false);
  });
});

describe('writeTextSchema', () => {
  it('needs the product; the wish is optional', () => {
    expect(writeTextSchema.safeParse({ productId: 'prod_1' }).success).toBe(true);
    expect(writeTextSchema.safeParse({ productId: '' }).success).toBe(false);
    expect(writeTextSchema.safeParse({ productId: 'prod_1', wish: 'a'.repeat(501) }).success).toBe(false);
  });
});

describe('startOfferSchema', () => {
  it('takes a whole percentage and a last day', () => {
    expect(startOfferSchema.parse({ percent: 20, until: '2027-01-31', code: ' BOWL20 ' })).toEqual({ percent: 20, until: '2027-01-31', code: 'BOWL20' });
  });

  it.each([
    ['no discount', { percent: 0, until: '2027-01-31' }],
    ['nearly everything off', { percent: 91, until: '2027-01-31' }],
    ['half a percent', { percent: 12.5, until: '2027-01-31' }],
    ['a date as people write it', { percent: 20, until: '31-01-2027' }],
    ['no last day', { percent: 20 }],
  ])('refuses %s', (_name, input) => {
    expect(startOfferSchema.safeParse(input).success).toBe(false);
  });
});

describe('storeIdeaSchema', () => {
  it('takes the wish, on the page that is open', () => {
    expect(storeIdeaSchema.parse({ text: ' warmer ', template: 'home' })).toEqual({ text: 'warmer', template: 'home' });
    expect(storeIdeaSchema.safeParse({ text: ' ' }).success).toBe(false);
    expect(storeIdeaSchema.safeParse({ text: 'a'.repeat(1001) }).success).toBe(false);
  });
});
