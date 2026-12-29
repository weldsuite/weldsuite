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
}

export interface AssistantSettingsPatch {
  tasks?: Partial<AssistantSettings['tasks']>;
  people?: Partial<AssistantSettings['people']>;
  fallbackDays?: number;
  twoPeopleFrom?: number | null;
}

export const assistantApi = {
  questions: (mine: boolean) =>
    weldbooksApi.get<DataEnvelope<AssistantQuestions>>(
      withQuery('/accounting-assistant/questions', mine ? 'mine=true' : ''),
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
  settings: () => weldbooksApi.get<DataEnvelope<AssistantSettings>>('/accounting-settings/assistant'),
  updateSettings: (patch: AssistantSettingsPatch) =>
    weldbooksApi.patch<DataEnvelope<AssistantSettings>>('/accounting-settings/assistant', patch),
};
