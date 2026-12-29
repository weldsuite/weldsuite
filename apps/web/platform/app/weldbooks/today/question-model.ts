/**
 * The words and the answer of a question about a bank line. Pure functions, so
 * every kind of question is tested without rendering the page.
 */
import type {
  AnswerInput,
  AssistantAccount,
  AssistantQuestion,
  DoneItem,
  Thought,
} from '@/lib/api/domains/weldbooks-assistant';
import type { TranslationsType } from '@/lib/i18n/types';

export type AssistantCopy = TranslationsType['weldbooksAssistant'];

export interface QuestionFormat {
  money: (amount: string | number, currency?: string) => string;
  date: (date: string) => string;
}

/** `text` with its `{placeholders}` filled in. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replaceAll(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

export function isMoneyIn(amount: string): boolean {
  return Number(amount) > 0;
}

/** An amount without its sign: the words say which way it went. */
export function plainAmount(amount: string): string {
  return amount.replace(/^-/, '');
}

/** Who the money went to or came from, as the bank or the matched document names them. */
export function counterparty(question: AssistantQuestion, copy: AssistantCopy['questions']): string {
  return question.line.counterpartyName?.trim() || question.suggestion?.contactName?.trim() || copy.someone;
}

function matchText(question: AssistantQuestion, copy: AssistantCopy['questions']): string {
  switch (question.suggestion?.type) {
    case 'invoice':
      return copy.ask.matchInvoice;
    case 'bill':
      return copy.ask.matchBill;
    case 'deposit':
      return copy.ask.matchDeposit;
    default:
      return copy.ask.matchPayment;
  }
}

/** The question in one sentence. */
export function questionText(question: AssistantQuestion, copy: AssistantCopy['questions'], format: QuestionFormat): string {
  const name = question.suggestion?.contactName?.trim() || counterparty(question, copy);
  const values = {
    name: question.kind === 'match' ? name : counterparty(question, copy),
    number: question.suggestion?.number ?? '',
    account: question.answer?.name ?? '',
    from: question.change ? format.money(question.change.from, question.line.currency) : '',
    to: question.change ? format.money(question.change.to, question.line.currency) : '',
  };
  switch (question.kind) {
    case 'match':
      return fill(matchText(question, copy), values);
    case 'transfer':
      return copy.ask.transfer;
    case 'rule':
      return fill(copy.ask.rule, values);
    case 'price_change':
      return fill(copy.ask.priceChange, values);
    case 'usual':
      return fill(copy.ask.usual, values);
    default:
      return fill(isMoneyIn(question.line.amount) ? copy.ask.newIn : copy.ask.newOut, values);
  }
}

/** What "Yes" books, or null when the books have no answer of their own. */
export function yesInput(question: AssistantQuestion): AnswerInput | null {
  const { suggestion, answer } = question;
  switch (question.kind) {
    case 'match':
      return suggestion ? { how: 'match', targetType: suggestion.type, targetId: suggestion.id } : null;
    case 'transfer':
      return { how: 'transfer', bankAccountId: question.transferTo };
    case 'rule':
      return suggestion ? { how: 'rule', targetId: suggestion.id, alsoLineIds: question.alsoLineIds } : null;
    case 'price_change':
    case 'usual':
      return answer ? categoryInput(question, answer) : null;
    default:
      return null;
  }
}

/** Booking the line, and the ones like it, to one account. */
export function categoryInput(
  question: AssistantQuestion,
  account: Pick<AssistantAccount, 'accountId' | 'taxRateId' | 'contactId'>,
  remember = false,
): AnswerInput {
  return {
    how: 'category',
    accountId: account.accountId,
    taxRateId: account.taxRateId ?? null,
    contactId: account.contactId ?? question.line.contactId,
    alsoLineIds: question.alsoLineIds,
    remember: remember && question.canRemember,
  };
}

/** The label of the "Yes" button: it names the account when it books to one. */
export function yesLabel(question: AssistantQuestion, copy: AssistantCopy['questions']): string {
  const books = question.kind === 'rule' || question.kind === 'usual' || question.kind === 'price_change';
  return books && question.answer ? fill(copy.yesBook, { account: question.answer.name }) : copy.yes;
}

/** What the person's words were understood as, and the answer that goes with it; null when unclear. */
export function understood(
  thought: Thought,
  question: AssistantQuestion,
  copy: AssistantCopy['questions'],
): { text: string; input: AnswerInput } | null {
  if (thought.action === 'category' && thought.answer) {
    return {
      text: fill(copy.understood, { account: thought.answer.name }),
      input: categoryInput(question, thought.answer, thought.remember),
    };
  }
  if (thought.action === 'private') {
    return { text: copy.understoodPrivate, input: { how: 'private', alsoLineIds: question.alsoLineIds } };
  }
  if (thought.action === 'transfer') return { text: copy.understoodTransfer, input: { how: 'transfer' } };
  return null;
}

/** What was booked, for the status line after an answer. */
export function bookedText(input: AnswerInput, accountName: string | null, copy: AssistantCopy['questions']): string {
  if (input.how === 'match') return copy.bookedMatch;
  if (input.how === 'private') return copy.bookedPrivate;
  if (input.how === 'transfer') return copy.bookedTransfer;
  return fill(copy.booked, { account: accountName ?? '' });
}

/**
 * The question to show: the chosen one, else the first that is open. `next` is
 * the one after it, back to the first at the end.
 */
export function stepOf(
  open: readonly AssistantQuestion[],
  chosen: string | null,
): { current: AssistantQuestion | null; index: number; next: string | null } {
  const index = Math.max(0, open.findIndex((question) => question.id === chosen));
  const current = open[index] ?? null;
  const after = open[(index + 1) % Math.max(open.length, 1)];
  return { current, index, next: after && after !== current ? after.id : null };
}

/** Why something was booked without asking. */
export function doneReason(item: DoneItem, copy: AssistantCopy['done']): string {
  if (item.reason === 'rule') {
    // A rule made from an answer is named "KPN B.V. → 4320 Telephone": the account is on the line already.
    const name = item.ruleName?.split(' → ')[0];
    return name ? fill(copy.reason.rule, { name }) : copy.reason.ruleGone;
  }
  return item.reason ? copy.reason[item.reason] : copy.reason.other;
}

/** "€9.00 more than usual", or null when the amount is what it always is. */
export function changeText(item: DoneItem, copy: AssistantCopy['done'], format: QuestionFormat): string | null {
  if (!item.change) return null;
  const difference = item.change.to - item.change.from;
  return fill(difference > 0 ? copy.change : copy.changeLess, {
    difference: format.money(Math.abs(difference), item.currency),
  });
}
