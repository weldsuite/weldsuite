/** The rule form of the Inbox settings as plain data: its starting values, what is wrong, and what it sends. */

import {
  CRM_RULE_MAX_DAYS,
  type CrmRuleAction,
  type CrmRuleTrigger,
  type CrmSignalRule,
  type CrmSignalRuleInput,
} from '@weldsuite/app-api-client/schemas/crm-signals';

export interface RuleForm {
  /** `null` until someone types one: the form then shows the trigger's name. */
  name: string | null;
  enabled: boolean;
  trigger: CrmRuleTrigger;
  days: number | undefined;
  record: 'company' | 'person';
  fieldId: string | undefined;
  companyStatus: string | undefined;
  pipelineId: string | undefined;
  minAmount: number | undefined;
  action: CrmRuleAction;
  subject: string;
  body: string;
}

/** A sensible number of days and next step for each thing to look for. */
const DEFAULTS: Record<CrmRuleTrigger, { days: number; action: CrmRuleAction }> = {
  no_contact: { days: 30, action: 'email' },
  deal_stuck: { days: 14, action: 'task' },
  deal_closing: { days: 7, action: 'call' },
  deal_overdue: { days: 1, action: 'task' },
  deal_won: { days: 30, action: 'email' },
  quote_waiting: { days: 7, action: 'email' },
  quote_expiring: { days: 5, action: 'email' },
  date_near: { days: 60, action: 'task' },
};

/** The rules the settings offer to start with. */
export const SUGGESTED_TRIGGERS: readonly CrmRuleTrigger[] = ['no_contact', 'deal_stuck', 'quote_waiting', 'date_near'];

export function defaultDays(trigger: CrmRuleTrigger): number {
  return DEFAULTS[trigger].days;
}

export function emptyRuleForm(trigger: CrmRuleTrigger): RuleForm {
  return {
    name: null,
    enabled: true,
    trigger,
    ...DEFAULTS[trigger],
    record: 'company',
    fieldId: undefined,
    companyStatus: undefined,
    pipelineId: undefined,
    minAmount: undefined,
    subject: '',
    body: '',
  };
}

export function ruleFormOf(rule: CrmSignalRule): RuleForm {
  return {
    name: rule.name,
    enabled: rule.enabled,
    trigger: rule.trigger,
    days: rule.days,
    record: rule.record === 'person' ? 'person' : 'company',
    fieldId: rule.fieldId ?? undefined,
    companyStatus: rule.companyStatus ?? undefined,
    pipelineId: rule.pipelineId ?? undefined,
    minAmount: rule.minAmount ?? undefined,
    action: rule.action,
    subject: rule.subject ?? '',
    body: rule.body ?? '',
  };
}

/** Another thing to look for: its own days and step, and none of the old filters. A name someone typed stays. */
export function withTrigger(form: RuleForm, trigger: CrmRuleTrigger): RuleForm {
  return { ...emptyRuleForm(trigger), name: form.name, enabled: form.enabled };
}

export type RuleProblem = 'name' | 'days' | 'fieldId' | 'minAmount';

/** The fields to correct before the rule can be saved, in the order of the form. */
export function ruleProblems(form: RuleForm): RuleProblem[] {
  const problems: RuleProblem[] = [];
  if (form.trigger === 'date_near' && !form.fieldId) problems.push('fieldId');
  if (!Number.isInteger(form.days) || form.days! < 1 || form.days! > CRM_RULE_MAX_DAYS) problems.push('days');
  if (form.minAmount !== undefined && (!Number.isInteger(form.minAmount) || form.minAmount < 0)) problems.push('minAmount');
  if (form.name !== null && !form.name.trim()) problems.push('name');
  return problems;
}

/** The whole rule for the API, which drops what the trigger doesn't use. */
export function ruleInput(form: RuleForm, defaultName: string): CrmSignalRuleInput {
  return {
    name: (form.name ?? defaultName).trim() || defaultName,
    enabled: form.enabled,
    trigger: form.trigger,
    days: form.days ?? 1,
    record: form.trigger === 'no_contact' ? form.record : null,
    fieldId: form.fieldId ?? null,
    companyStatus: form.companyStatus ?? null,
    pipelineId: form.pipelineId ?? null,
    minAmount: form.minAmount ?? null,
    action: form.action,
    subject: form.subject.trim() || null,
    body: form.body.trim() || null,
  };
}
