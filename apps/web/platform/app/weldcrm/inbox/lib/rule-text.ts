/** What the signals of a workspace's own rules say (ADR CRM-012): `signal-text.ts` for the kind `rule`. */

import type { CrmRuleRecord, CrmRuleTrigger, CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { Language } from '@weldsuite/i18n/locales';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { plural } from '@/lib/i18n/plural';
import type { TranslationsType } from '@/lib/i18n/types';

type RulesCopy = TranslationsType['crmInboxRules'];
type Values = Record<string, string | number>;

/** What members can use in their own subject and text, by what the rule is about. */
export const RULE_PLACEHOLDERS: Record<CrmRuleTrigger, readonly string[]> = {
  no_contact: ['name'],
  deal_stuck: ['name', 'title', 'amount', 'stage'],
  deal_closing: ['name', 'title', 'amount', 'date'],
  deal_overdue: ['name', 'title', 'amount', 'date'],
  deal_won: ['name', 'title', 'amount', 'date'],
  quote_waiting: ['name', 'number', 'amount', 'date'],
  quote_expiring: ['name', 'number', 'amount', 'date'],
  date_near: ['name', 'field', 'date'],
};

const RECORDS: readonly string[] = ['company', 'person', 'opportunity', 'quote'] satisfies CrmRuleRecord[];

export function isRuleRecord(type: string): type is CrmRuleRecord {
  return RECORDS.includes(type);
}

/** What the rule looked for. A signal says so itself, since its rule can be gone. */
function triggerOf(signal: CrmSignal): CrmRuleTrigger {
  return signal.facts.trigger ?? 'no_contact';
}

export function ruleName(signal: CrmSignal, copy: RulesCopy): string {
  return signal.rule?.name ?? copy.deleted;
}

export function ruleSentence(signal: CrmSignal, copy: RulesCopy, values: Values, language: Language): string {
  const said = copy.said[triggerOf(signal)];
  const template = typeof said === 'string' ? said : plural(signal.facts.days ?? 1, said, language);
  return fillTemplate(template, values);
}

/** The question after it, for the step the rule suggests. */
export function ruleQuestion(signal: CrmSignal, copy: RulesCopy): string {
  const action = signal.suggestedAction;
  return action && action !== 'open' ? copy.next[action] : '';
}

/** The rule's own subject and text, or the standard ones. */
export function ruleDraft(signal: CrmSignal, copy: RulesCopy): { subject: string; body: string } {
  const standard = copy.drafts[triggerOf(signal)];
  return { subject: signal.rule?.subject || standard.subject, body: signal.rule?.body || standard.body };
}

/** The rule's own title when it suggests a task, or the standard one. */
export function ruleTaskTitle(signal: CrmSignal, copy: RulesCopy): string {
  const own = signal.suggestedAction === 'task' ? signal.rule?.subject : null;
  return own || copy.tasks[triggerOf(signal)];
}
