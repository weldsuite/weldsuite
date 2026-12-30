import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import type { ApprovalQuestion, CommerceDone, OrderNow, OrderQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { amount, clock } from './assistant-format';
import { customerLabel, doneText, nowText, overLimit, questionText, raisedLimit, waitingText } from './assistant-text';

const copy = en.weldcommerceAssistant;
const base = {
  id: 'q1',
  orderId: 'ord_1',
  orderNumber: '1001',
  customerName: 'Kim',
  customerEmail: null,
  total: 400,
  currency: 'EUR',
  since: '2026-12-01T10:00:00Z',
  mine: true,
};
const approval: ApprovalQuestion = {
  ...base,
  kind: 'approval',
  companyId: null,
  companyName: 'Acme',
  reason: 'company_threshold',
  limit: 300,
  open: 700,
  creditLimit: null,
  invoicesPaid: 0,
  paidEarlyDays: null,
};
const item = { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null };
const sentAt = '2026-12-01T10:30:00Z';

describe('what happens now with an order', () => {
  const cases: Array<[OrderNow, string]> = [
    [{ code: 'waits_payment', since: null }, 'Waits for the payment'],
    [{ code: 'waits_payment', since: '2026-12-01' }, 'Waits for the payment since December 1'],
    [{ code: 'payment_failed', linkSentAt: null }, 'The payment failed'],
    [{ code: 'payment_failed', linkSentAt: sentAt }, `The payment failed, a new link went out at ${clock(sentAt)}`],
    [{ code: 'waits_stock', itemName: 'Blue bowl', expectedOn: null }, 'Waits for Blue bowl'],
    [{ code: 'waits_stock', itemName: 'Blue bowl', expectedOn: '2026-12-24' }, 'Waits for Blue bowl until about December 24'],
    [{ code: 'unknown_product', itemName: 'BWL-9' }, 'Has an unknown product: BWL-9'],
    [{ code: 'picking', round: null }, 'Being picked'],
    [{ code: 'picking', round: 7 }, 'In picking round 7'],
    [{ code: 'shipped', carrier: 'DHL', trackingUrl: null, at: '2026-12-03' }, 'Sent with DHL on December 3'],
    [{ code: 'shipped', carrier: 'DHL', trackingUrl: null, at: null }, 'Sent with DHL'],
    [{ code: 'shipped', carrier: null, trackingUrl: null, at: '2026-12-03' }, 'Sent on December 3'],
    [{ code: 'shipped', carrier: null, trackingUrl: null, at: null }, 'Sent'],
    [{ code: 'delivered', at: '2026-12-04' }, 'Delivered on December 4'],
    [{ code: 'delivered', at: null }, 'Delivered'],
    [{ code: 'refunded' }, 'Money returned'],
  ];
  it.each(cases)('%o reads "%s"', (now, text) => {
    expect(nowText(now, copy.orders)).toBe(text);
  });

  it('says why it waits for a person', () => {
    expect(waitingText({ code: 'waits_stock', itemName: 'Blue bowl', expectedOn: null }, copy.orders)).toBe('Waits for you: there is not enough Blue bowl');
    expect(waitingText({ code: 'unknown_product', itemName: 'BWL-9' }, copy.orders)).toBe('Waits for you: I do not know BWL-9');
    expect(waitingText({ code: 'waits_approval' }, copy.orders)).toBe('Waits for you: it needs your yes');
    expect(waitingText({ code: 'packing' }, copy.orders)).toBe('Waits for you: it needs you');
  });
});

describe('the limit of a company', () => {
  it('counts one order against the threshold, and everything open against a buyer’s limit', () => {
    expect(overLimit(approval)).toBe(100);
    expect(overLimit({ ...approval, reason: 'buyer_limit' })).toBe(800);
    expect(overLimit({ ...approval, limit: 400 })).toBeNull();
    expect(overLimit({ ...approval, limit: null })).toBeNull();
  });

  it('offers the next round 500 above what would be open', () => {
    expect(raisedLimit(approval)).toBe(1500);
    expect(raisedLimit({ ...approval, open: 100 })).toBe(1000);
    expect(raisedLimit({ ...approval, limit: null })).toBeNull();
    expect(raisedLimit({ ...approval, reason: 'buyer_limit' })).toBeNull();
  });
});

describe('what a question asks', () => {
  const text = (question: OrderQuestion) => questionText(question, copy.question);

  it('tells how a company pays before asking to let its order through', () => {
    expect(text(approval).headline).toBe(`The order of Acme is ${amount(100, 'EUR')} over what they may order without you. Let it through?`);
    expect(text(approval).detail).toBe(`I have no paid invoices from them yet. With this order ${amount(1100, 'EUR')} is open.`);
    expect(text({ ...approval, invoicesPaid: 1, paidEarlyDays: 0.2 }).detail).toContain('They paid 1 invoice.');
    expect(text({ ...approval, invoicesPaid: 4, paidEarlyDays: 2.2 }).detail).toContain('They paid all 4 invoices, 2 days early on average.');
    expect(text({ ...approval, invoicesPaid: 1, paidEarlyDays: -1 }).detail).toContain('They paid their 1 invoice, 1 day late on average.');
    expect(text({ ...approval, creditLimit: 1000 }).detail).toContain(`They may owe you up to ${amount(1000, 'EUR')}. With this order that is ${amount(1100, 'EUR')}.`);
  });

  it('does not speak of a limit that is gone', () => {
    expect(text({ ...approval, limit: null, companyName: null }).headline).toBe(`Kim has an order of ${amount(400, 'EUR')} waiting for your yes. Let it through?`);
  });

  it('reads the address back, and shows a dash when there is none', () => {
    const address = { address1: 'Kerkstraat', address2: null, postalCode: '3511', city: 'Utrecht', country: 'NL' };
    expect(text({ ...base, kind: 'address', address, problem: 'no_house_number' })).toEqual({
      headline: 'The address of Kim cannot be delivered to.',
      detail: 'The order says Kerkstraat, 3511 Utrecht, NL. There is no house number.',
    });
    const none = { address1: null, address2: null, postalCode: null, city: null, country: null };
    expect(text({ ...base, kind: 'address', address: none, problem: 'no_street' }).detail).toBe('The order says —. There is no street.');
  });

  it('says what is owed and when a link went out', () => {
    expect(text({ ...base, kind: 'payment_failed', failedAt: null, linkSentAt: null }).detail).toBe(`They owe ${amount(400, 'EUR')}.`);
    expect(text({ ...base, kind: 'payment_failed', failedAt: null, linkSentAt: sentAt }).detail).toContain(`I sent a link at ${clock(sentAt)}.`);
  });

  it('names the line nobody knows, with their own number when there is one', () => {
    const unknown = { ...base, kind: 'unknown_product', orderItemId: 'i1', itemName: 'Bowl', itemSku: null, quantity: 2, suggestions: [] } as const;
    expect(text({ ...unknown, suggestions: [] })).toEqual({ headline: 'Which product is "Bowl"?', detail: '2 of it, in order 1001.' });
    expect(text({ ...unknown, suggestions: [], itemSku: 'BWL-9' }).detail).toBe('2 of it, in order 1001. Their number: BWL-9.');
  });

  it('says what is missing and when more comes', () => {
    const stock = { ...base, kind: 'no_stock', item, needed: 5, free: 2, expectedOn: null } as const;
    expect(text(stock)).toEqual({ headline: 'There is not enough Blue bowl for order 1001.', detail: '5 wanted, 2 free.' });
    expect(text({ ...stock, expectedOn: '2026-12-24' }).detail).toBe('5 wanted, 2 free. New stock is expected around December 24.');
  });

  it('has a word for a customer without a name', () => {
    expect(customerLabel({ ...approval, companyName: null, customerName: '  ' }, 'This customer')).toBe('This customer');
  });
});

describe('what was done', () => {
  const done = (what: CommerceDone['what'], params: CommerceDone['params']): CommerceDone => ({
    id: 'd1',
    what,
    why: 'you_said',
    params,
    entityType: null,
    entityId: null,
    at: sentAt,
    canUndo: true,
    undone: false,
  });

  it('writes out money and dates', () => {
    expect(doneText(done('raised_limit', { company: 'Acme', from: 300, to: 1500, currency: 'USD' }), copy.done)).toEqual({
      what: `Acme may now order up to ${amount(1500, 'USD')} without you, it was ${amount(300, 'USD')}`,
      why: 'You said so',
    });
    expect(doneText(done('started_offer', { product: 'Blue bowl', percent: 20, until: '2027-01-15' }), copy.done).what).toBe(
      'Started 20% off on Blue bowl until January 15',
    );
  });

  it('leaves out what is not known instead of writing "null"', () => {
    expect(doneText(done('raised_limit', { company: null, from: null, to: 500 }), copy.done).what).not.toMatch(/null|undefined|\{/);
  });
});
