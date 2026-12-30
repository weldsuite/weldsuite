import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import type { DoneItem, Thought } from '@/lib/api/domains/weldbooks-assistant';
import {
  bookedText,
  categoryInput,
  changeText,
  doneReason,
  questionText,
  stepOf,
  understood,
  yesInput,
  yesLabel,
} from './question-model';
import { software, testQuestion } from './test-question';

const copy = en.weldbooksAssistant.questions;
const done = en.weldbooksAssistant.done;
const format = { money: (amount: string | number, currency?: string) => `${currency} ${amount}`, date: (date: string) => date };

const invoice = {
  type: 'invoice' as const,
  id: 'inv_1',
  number: '2026-014',
  contactName: 'Bakkerij Smit',
  amount: '242.00',
  confidence: 0.7,
  reasons: ['exact amount match'],
};

describe('the question in words, and what Yes books', () => {
  it('a payment that fits an invoice', () => {
    const question = testQuestion({ kind: 'match', suggestion: invoice });
    expect(questionText(question, copy, format)).toBe('Did Bakkerij Smit pay invoice 2026-014 with this?');
    expect(yesInput(question)).toEqual({ how: 'match', targetType: 'invoice', targetId: 'inv_1' });
    expect(yesLabel(question, copy)).toBe('Yes, that is right');
  });

  it('the usual payment goes to the usual account, and so do the ones like it', () => {
    const question = testQuestion({ kind: 'usual', answer: software, alsoLineIds: ['btx_2'] });
    expect(questionText(question, copy, format)).toBe('Adobe again. Book it to Software, like before?');
    expect(yesInput(question)).toEqual({
      how: 'category',
      accountId: 'acc_sw',
      taxRateId: 'tax_21',
      contactId: null,
      alsoLineIds: ['btx_2'],
      remember: false,
    });
    expect(yesLabel(question, copy)).toBe('Yes, book it to Software');
  });

  it('a price change names both amounts', () => {
    const question = testQuestion({ kind: 'price_change', answer: software, change: { from: 40, to: 45 } });
    expect(questionText(question, copy, format)).toBe('Adobe went from EUR 40 to EUR 45. Is that right?');
  });

  it('a rule books by the rule, a transfer to the account the books found', () => {
    expect(yesInput(testQuestion({ kind: 'rule', suggestion: { ...invoice, type: 'rule', id: 'rule_1' }, alsoLineIds: ['btx_2'] }))).toEqual({
      how: 'rule',
      targetId: 'rule_1',
      alsoLineIds: ['btx_2'],
    });
    expect(yesInput(testQuestion({ kind: 'transfer', transferTo: 'ba_2' }))).toEqual({ how: 'transfer', bankAccountId: 'ba_2' });
  });

  it('an unknown payment has no Yes, and is asked by the way the money went', () => {
    expect(yesInput(testQuestion())).toBeNull();
    expect(questionText(testQuestion(), copy, format)).toBe('What did you buy from Adobe?');
    const income = testQuestion({ line: { ...testQuestion().line, amount: '45.00', counterpartyName: null } });
    expect(questionText(income, copy, format)).toBe('What did an unknown sender pay you for?');
  });
});

describe('the person’s own words', () => {
  const thought: Thought = { action: 'category', answer: software, remember: true, sure: true, why: '' };

  it('remembers only what can be remembered', () => {
    expect(understood(thought, testQuestion(), copy)?.input.remember).toBe(true);
    expect(understood(thought, testQuestion({ canRemember: false }), copy)?.input.remember).toBe(false);
  });

  it('books nothing when it was not clear', () => {
    expect(understood({ ...thought, action: 'unclear', answer: null }, testQuestion(), copy)).toBeNull();
  });

  it('reads private and transfers', () => {
    expect(understood({ ...thought, action: 'private', answer: null }, testQuestion(), copy)?.input.how).toBe('private');
    expect(understood({ ...thought, action: 'transfer', answer: null }, testQuestion(), copy)?.input.how).toBe('transfer');
  });
});

describe('what was done', () => {
  it('says where an answer went', () => {
    expect(bookedText(categoryInput(testQuestion(), software), 'Software', copy)).toBe('Booked to Software.');
    expect(bookedText({ how: 'private' }, null, copy)).toBe('Booked as private.');
  });

  it('says why something was booked alone, and what changed', () => {
    const item = { ...testQuestion().line, reason: 'rule', ruleName: 'Adobe', change: { from: 40, to: 45 } } as DoneItem;
    expect(doneReason(item, done)).toBe('You taught me: Adobe');
    expect(doneReason({ ...item, ruleName: null }, done)).toBe('You taught me this');
    expect(doneReason({ ...item, reason: 'document_match' }, done)).toBe('It matches an invoice or bill exactly');
    expect(changeText(item, done, format)).toBe('EUR 5 more than usual');
    expect(changeText({ ...item, change: { from: 45, to: 40 } }, done, format)).toBe('EUR 5 less than usual');
  });
});

describe('which question comes next', () => {
  const list = ['a', 'b', 'c'].map((id) => testQuestion({ id }));

  it('is the chosen one, then the one after it, back to the first at the end', () => {
    expect(stepOf(list, null)).toMatchObject({ current: { id: 'a' }, index: 0, next: 'b' });
    expect(stepOf(list, 'c')).toMatchObject({ current: { id: 'c' }, index: 2, next: 'a' });
    expect(stepOf(list, 'gone')).toMatchObject({ current: { id: 'a' }, next: 'b' });
    expect(stepOf(list.slice(0, 1), 'a')).toMatchObject({ index: 0, next: null });
    expect(stepOf([], null)).toEqual({ current: null, index: 0, next: null });
  });
});
