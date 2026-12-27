import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { Language } from '@weldsuite/i18n/locales';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { plainTextToHtml } from '@/app/weldmail/lib/compose-body';
import type { TranslationsType } from '@/lib/i18n/types';
import { formatCurrency } from '@/lib/utils';
import { formatWeldbooksDate, weldbooksDateLocale } from '@/lib/weldbooks/format';

type Copy = TranslationsType['crmInbox'];

/** Who the signal is about: the person, else the company. */
export function signalName(signal: CrmSignal, copy: Copy): string {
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
function valuesOf(signal: CrmSignal, copy: Copy, language: Language): Record<string, string | number> {
  const details = signal.source.details;
  return {
    name: signalName(signal, copy),
    number: details?.number ?? copy.unknown.number,
    amount: money(details?.balanceDue, details?.currency),
    date: formatWeldbooksDate(details?.dueDate, { locale: weldbooksDateLocale(language, null) }),
    title: details?.title || copy.unknown.title,
    rating: signal.facts.rating ?? '',
    change: signal.facts.change ?? '',
  };
}

function sentenceOf(signal: CrmSignal, copy: Copy): string {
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
export function signalSentence(signal: CrmSignal, copy: Copy, language: Language): string {
  return fillTemplate(sentenceOf(signal, copy), valuesOf(signal, copy, language));
}

/** The email a signal opens in the composer, for the member to edit and send. */
export function signalDraft(signal: CrmSignal, copy: Copy, language: Language): { subject: string; text: string; html: string } {
  const values = valuesOf(signal, copy, language);
  const firstName = signal.person?.firstName?.trim();
  const greeting = firstName ? fillTemplate(copy.drafts.greeting, { firstName }) : copy.drafts.greetingWithoutName;
  const draft = copy.drafts[signal.kind];
  const text = `${greeting}\n\n${fillTemplate(draft.body, values)}`;
  return { subject: fillTemplate(draft.subject, values), text, html: plainTextToHtml(text) };
}

export function signalTaskTitle(signal: CrmSignal, copy: Copy, language: Language): string {
  return fillTemplate(copy.tasks[signal.kind], valuesOf(signal, copy, language));
}

/** The screen of the record behind the signal; for usage, the customer. */
export function signalSourcePath(signal: CrmSignal): string {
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
