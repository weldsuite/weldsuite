/** A question for the tests of the assistant's screens. */
import type { AssistantAccount, AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';

export const software: AssistantAccount = { accountId: 'acc_sw', code: '4500', name: 'Software', taxRateId: 'tax_21', contactId: null };

export function testQuestion(overrides: Partial<AssistantQuestion> = {}): AssistantQuestion {
  const id = overrides.id ?? 'btx_1';
  return {
    id,
    kind: 'new',
    line: {
      id,
      bankAccountId: 'ba_1',
      date: '2026-12-01',
      amount: '-45.00',
      currency: 'EUR',
      description: 'Subscription', // i18n-ignore: a bank line
      counterpartyName: 'Adobe',
      counterpartyIban: null,
      contactId: null,
    },
    suggestion: null,
    transferTo: null,
    answer: null,
    choices: [],
    change: null,
    earlier: [],
    alsoLineIds: [],
    hasDocument: false,
    canRemember: true,
    askedTo: [],
    waited: false,
    mine: true,
    ...overrides,
  };
}
