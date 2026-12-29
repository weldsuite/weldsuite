/**
 * WeldBooks "AI first" client (Rust only: edition feature `books-assistant`):
 * the bank lines the books could not place, as questions; the answer to one;
 * what a line probably is, by AI; what was booked without asking; and what the
 * assistant may do. Shapes mirror `rust/modules/books-banking/src/assistant.rs`
 * and `rust/modules/books/src/accounting_settings.rs`. Every answer is `{ data }`.
 */
import { withQuery } from '@/lib/with-query';
import { weldbooksApi } from '../weldbooks-client';
import type { DataEnvelope } from './weldbooks-processing';
import type { SuggestionType } from './weldbooks-banking';

export type QuestionKind = 'match' | 'transfer' | 'rule' | 'price_change' | 'usual' | 'new';

export interface AssistantLine {
  id: string;
  bankAccountId: string;
  date: string;
  /** A decimal string; negative is money out. */
  amount: string;
  currency: string;
  description: string | null;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  contactId: string | null;
}

export interface AssistantAccount {
  accountId: string;
  code: string;
  name: string;
  taxRateId?: string | null;
  contactId?: string | null;
  /** How often the counterparty was booked to it before. */
  times?: number;
}

export interface AssistantSuggestion {
  type: SuggestionType;
  id: string;
  number: string | null;
  contactName: string | null;
  amount: string;
  confidence: number;
  reasons: string[];
}

export interface PriceChange {
  from: number;
  to: number;
}

export interface AssistantQuestion {
  /** The bank line's id. */
  id: string;
  kind: QuestionKind;
  line: AssistantLine;
  suggestion: AssistantSuggestion | null;
  /** The own bank account the money went to or came from (`transfer`). */
  transferTo: string | null;
  /** The account to book it to, when the books know one. */
  answer: AssistantAccount | null;
  /** Accounts to pick from when nothing is known. */
  choices: AssistantAccount[];
  change: PriceChange | null;
  earlier: Array<{ id: string; date: string; amount: string; account: AssistantAccount | null }>;
  /** Other lines of the same counterparty that get the same answer. */
  alsoLineIds: string[];
  hasDocument: boolean;
  /** Whether the answer can be made a rule. */
  canRemember: boolean;
  /** The members it was meant for; empty is everyone. */
  askedTo: string[];
  waited: boolean;
  /** Everyone it was meant for has a day off today. */
  away?: boolean;
  mine: boolean;
}

export interface AssistantQuestions {
  questions: AssistantQuestion[];
  /** Every bank line still to book. */
  total: number;
  /** How many of the lines looked at the caller is asked about. */
  mine: number;
  /** How many of them only colleagues are asked about. */
  others: number;
  /** More lines wait than one request looks at. */
  more: boolean;
}

export type AnswerHow = 'match' | 'category' | 'rule' | 'transfer' | 'private';

export interface AnswerInput {
  how: AnswerHow;
  targetType?: SuggestionType;
  targetId?: string;
  accountId?: string;
  taxRateId?: string | null;
  contactId?: string | null;
  bankAccountId?: string | null;
  alsoLineIds?: string[];
  remember?: boolean;
}

export interface AnswerResult {
  id: string;
  booked: string[];
  skipped: string[];
  rule: { id: string; name: string } | null;
}

export interface Thought {
  action: 'category' | 'private' | 'transfer' | 'unclear';
  answer: AssistantAccount | null;
  remember: boolean;
  sure: boolean;
  why: string;
}

export type DoneReason = 'document_match' | 'own_account_transfer' | 'tax_authority' | 'rule';

export interface DoneItem extends AssistantLine {
  reason: DoneReason | null;
  ruleId: string | null;
  ruleName: string | null;
  account: AssistantAccount | null;
  journalEntryId: string | null;
  /** The member who answered; absent for what was booked without one. */
  bookedBy?: string | null;
  invoiceId: string | null;
  billId: string | null;
  change: PriceChange | null;
}

export interface DonePage {
  items: DoneItem[];
  total: number;
  nextCursor: string | null;
}

export type DoneDirection = 'all' | 'in' | 'out';

export type AssistantTask = 'matchDocuments' | 'applyRules' | 'transfers' | 'taxPayments';
export type AssistantArea = 'sales' | 'purchases' | 'bank';

export interface AssistantSettings {
  entityId: string;
  tasks: Record<AssistantTask, 'auto' | 'ask'>;
  people: Record<AssistantArea, string[]>;
  fallbackDays: number;
  /** A payment batch of this much needs a second person; null never does. */
  twoPeopleFrom: number | null;
  /** What the person likes to keep in the bank; the look ahead warns under it. */
  keepAtLeast: number | null;
  /** Who would say the second yes to a payment of the caller's; empty is nobody. */
  secondPeople?: string[];
}

export interface AssistantSettingsPatch {
  tasks?: Partial<AssistantSettings['tasks']>;
  people?: Partial<AssistantSettings['people']>;
  fallbackDays?: number;
  twoPeopleFrom?: number | null;
  keepAtLeast?: number | null;
}

export type ForecastKind = 'invoice' | 'bill' | 'habit' | 'usual' | 'vat';

/** One thing that is probably going to happen to the bank balance. */
export interface ForecastEvent {
  date: string;
  /** A decimal string; negative is money out. */
  amount: string;
  kind: ForecastKind;
  /** Who it is with, or the VAT period; empty when the screen names it. */
  label: string;
  id: string | null;
  contactId: string | null;
}

export interface Forecast {
  currency: string;
  today: string;
  until: string;
  balance: string;
  keepAtLeast: number | null;
  events: ForecastEvent[];
}

/** Something to try: money every month, money once, or a customer who pays late. */
export type WhatIf =
  | { kind: 'monthly' | 'once'; amount: string; estimated: boolean; from: string; label: string }
  | { kind: 'late'; contactId: string | null; customer: string | null; days: number; label: string }
  | { kind: 'unclear' };

/** Where a line of the invoice comes from; `name` is the project or the earlier invoice. */
export interface InvoiceLineReason {
  lineId: string;
  kind: 'hours' | 'cost' | 'earlier';
  name: string;
  from?: string | null;
  to?: string | null;
}

/** The draft a sentence became, or what is still needed to make one. */
export type InvoiceIdea =
  | { invoiceId: string; why: InvoiceLineReason[]; noPrice: string[] }
  | { ask: 'customer' | 'noHours' | 'lines' | 'change'; choices: Array<{ contactId: string; name: string }> };

export interface InvoiceSentence {
  text: string;
  /** Changes this draft instead of making one. */
  invoiceId?: string;
  /** The customer, when the words name more than one. */
  contactId?: string;
}

export const assistantApi = {
  invoiceFromSentence: (input: InvoiceSentence) =>
    weldbooksApi.post<DataEnvelope<InvoiceIdea>>('/accounting-invoice-ideas', input),
  questions: (mine: boolean) =>
    weldbooksApi.get<DataEnvelope<AssistantQuestions>>(
      withQuery('/accounting-assistant/questions', mine ? 'mine=true' : ''),
    ),
  /** The question about one line; none when it is booked, or not in the current books. */
  question: (lineId: string) =>
    weldbooksApi.get<DataEnvelope<AssistantQuestions>>(
      withQuery('/accounting-assistant/questions', `lineId=${encodeURIComponent(lineId)}`),
    ),
  answer: (lineId: string, input: AnswerInput) =>
    weldbooksApi.post<DataEnvelope<AnswerResult>>(`/accounting-assistant/questions/${lineId}/answer`, input),
  think: (lineId: string, text?: string) =>
    weldbooksApi.post<DataEnvelope<Thought>>(`/accounting-assistant/questions/${lineId}/think`, text ? { text } : {}),
  done: (direction: DoneDirection, cursor: string | null) => {
    const params = new URLSearchParams();
    if (direction !== 'all') params.set('direction', direction);
    if (cursor) params.set('cursor', cursor);
    return weldbooksApi.get<DataEnvelope<DonePage>>(withQuery('/accounting-assistant/done', params.toString()));
  },
  /** What colleagues answered and nobody has looked at yet, for the accountant. */
  toReview: () => weldbooksApi.get<DataEnvelope<DonePage>>('/accounting-assistant/done?by=person&limit=5'),
  forecast: (days: number) => weldbooksApi.get<DataEnvelope<Forecast>>(withQuery('/accounting-forecast', `days=${days}`)),
  whatIf: (text: string) => weldbooksApi.post<DataEnvelope<WhatIf>>('/accounting-forecast/what-if', { text }),
  settings: () => weldbooksApi.get<DataEnvelope<AssistantSettings>>('/accounting-settings/assistant'),
  updateSettings: (patch: AssistantSettingsPatch) =>
    weldbooksApi.patch<DataEnvelope<AssistantSettings>>('/accounting-settings/assistant', patch),
};
