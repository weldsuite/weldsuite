import type { CrmSignal, CrmSignalKind } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { Language } from '@weldsuite/i18n/locales';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { plainTextToHtml } from '@/app/weldmail/lib/compose-body';
import type { TranslationsType } from '@/lib/i18n/types';
import { formatCurrency } from '@/lib/utils';
import { formatWeldbooksDate, weldbooksDateLocale } from '@/lib/weldbooks/format';
import { isRuleRecord, ruleDraft, ruleName, ruleQuestion, ruleSentence, ruleTaskTitle } from './rule-text';

/** The texts of the Inbox (`t.crmInbox`), and of the workspace's own rules. */
export type SignalCopy = TranslationsType['crmInbox'] & { rules: TranslationsType['crmInboxRules'] };

export function signalCopy(t: Pick<TranslationsType, 'crmInbox' | 'crmInboxRules'>): SignalCopy {
  return { ...t.crmInbox, rules: t.crmInboxRules };
}

/** Who the signal is about: the person, else the company. */
export function signalName(signal: CrmSignal, copy: SignalCopy): string {
  return signal.person?.name || signal.company?.name || copy.unknown.name;
}

/** The address, or the number, of whoever the signal is about. */
export function signalContact(signal: CrmSignal, field: 'email' | 'phone'): string | null {
  return signal.person?.[field] || signal.company?.[field] || null;
}

function money(value: string | null | undefined, currency: string | null | undefined): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? formatCurrency(amount, currency || 'EUR') : '';
}

/** What the sentences and the drafts can say, read from the record behind the signal. */
function valuesOf(signal: CrmSignal, copy: SignalCopy, language: Language): Record<string, string | number> {
  const details = signal.source.details;
  return {
    name: signalName(signal, copy),
    number: details?.number ?? copy.unknown.number,
    amount: money(details?.balanceDue, details?.currency),
    date: formatWeldbooksDate(details?.sentAt && signal.facts.trigger === 'quote_waiting' ? details.sentAt : details?.dueDate, { locale: weldbooksDateLocale(language, null) }),
    title: details?.title || copy.unknown.title,
    rating: signal.facts.rating ?? '',
    change: signal.facts.change ?? '',
    stage: details?.stage ?? '',
    field: details?.field ?? copy.rules.deleted,
  };
}

/** What kind of signal it is, or the name of the rule that found it. */
export function signalLabel(signal: CrmSignal, copy: SignalCopy): string {
  return signal.kind === 'rule' ? ruleName(signal, copy.rules) : copy.kinds[signal.kind];
}

/** The question after what happened. */
export function signalQuestion(signal: CrmSignal, copy: SignalCopy): string {
  return signal.kind === 'rule' ? ruleQuestion(signal, copy.rules) : copy.next[signal.kind];
}

function sentenceOf(signal: CrmSignal & { kind: CrmSignalKind }, copy: SignalCopy): string {
  switch (signal.kind) {
    case 'sign_stalled':
      return signal.facts.outcome === 'declined' ? copy.said.declined : copy.said.expired;
    case 'reply_interested':
      return signal.facts.label === 'meeting_request' ? copy.said.meeting : copy.said.interested;
    default:
      return copy.said[signal.kind];
  }
}

/** What happened, in one sentence. */
export function signalSentence(signal: CrmSignal, copy: SignalCopy, language: Language): string {
  const values = valuesOf(signal, copy, language);
  if (signal.kind === 'rule') return ruleSentence(signal, copy.rules, values, language);
  return fillTemplate(sentenceOf({ ...signal, kind: signal.kind }, copy), values);
}

/** The email a signal opens in the composer, for the member to edit and send. */
export function signalDraft(signal: CrmSignal, copy: SignalCopy, language: Language): { subject: string; text: string; html: string } {
  const values = valuesOf(signal, copy, language);
  const firstName = signal.person?.firstName?.trim();
  const greeting = firstName ? fillTemplate(copy.drafts.greeting, { firstName }) : copy.drafts.greetingWithoutName;
  const draft = signal.kind === 'rule' ? ruleDraft(signal, copy.rules) : copy.drafts[signal.kind];
  const text = `${greeting}\n\n${fillTemplate(draft.body, values)}`;
  return { subject: fillTemplate(draft.subject, values), text, html: plainTextToHtml(text) };
}

export function signalTaskTitle(signal: CrmSignal, copy: SignalCopy, language: Language): string {
  return fillTemplate(signal.kind === 'rule' ? ruleTaskTitle(signal, copy.rules) : copy.tasks[signal.kind], valuesOf(signal, copy, language));
}

/** What the link to the record behind the signal says. */
export function signalSourceLabel(signal: CrmSignal, copy: SignalCopy): string {
  const { type } = signal.source;
  if (signal.kind !== 'rule') return copy.openSource[signal.kind];
  return copy.rules.openSource[isRuleRecord(type) ? type : 'company'];
}

/**
 * The screen of the record behind the signal; for usage, the customer. A deal opens in a panel over
 * the Inbox: `inbox` is the Inbox's own address, so the view and the open signal stay.
 */
export function signalSourcePath(signal: CrmSignal, inbox = '/weldcrm/inbox'): string {
  const { type, id, details } = signal.source;
  switch (type) {
    case 'invoice':
      return `/weldbooks/invoices/${id}`;
    case 'sign_envelope':
      return `/weldsign/${id}`;
    case 'desk_conversation':
      return `/welddesk/inbox/${id}`;
    case 'panel_project':
      if (signal.person) return personPath(signal.person.id);
      return signal.company ? companyPath(signal.company.id) : '/weldcrm/companies';
    case 'company':
      return companyPath(id);
    case 'person':
      return personPath(id);
    case 'opportunity':
      // Deals have no list that opens one by its address: the panel opens over the Inbox.
      return `${inbox}${inbox.includes('?') ? '&' : '?'}stack=opportunity:${id}:panel`;
    case 'quote':
      return `/weldbooks/quotes?stack=quote:${id}:panel`;
    case 'reach_message':
      return details?.threadKey ? `/weldreach/inbox?thread=${encodeURIComponent(details.threadKey)}` : '/weldreach/inbox';
  }
}

export function personPath(id: string): string {
  return `/weldcrm/people?stack=person:${id}:panel`;
}

export function companyPath(id: string): string {
  return `/weldcrm/companies?stack=company:${id}:panel`;
}
