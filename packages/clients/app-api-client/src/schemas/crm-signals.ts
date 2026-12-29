/**
 * The WeldCRM Inbox (`/api/crm-signals`, Rust backend): something that
 * happened around a person or a company, with a suggested next step. Zod 4.
 */

import { z } from 'zod';

/** What WeldSuite signals by itself, in the order the settings list them. */
export const CRM_SIGNAL_KINDS = [
  'invoice_overdue',
  'sign_stalled',
  'reply_interested',
  'support_unhappy',
  'support_late',
  'usage_up',
  'usage_down',
] as const;
export const crmSignalKindSchema = z.enum(CRM_SIGNAL_KINDS);
export type CrmSignalKind = z.infer<typeof crmSignalKindSchema>;

/** The kind of a signal one of the workspace's own rules found. */
export const CRM_RULE_KIND = 'rule';

export const CRM_SIGNAL_ACTIONS = ['email', 'task', 'call', 'open'] as const;
export const crmSignalActionSchema = z.enum(CRM_SIGNAL_ACTIONS);
/** What a signal suggests and what a member did; `open` as something done is "handled in another way". */
export type CrmSignalAction = z.infer<typeof crmSignalActionSchema>;

/** What a rule can look for. */
export const CRM_RULE_TRIGGERS = [
  'no_contact',
  'deal_stuck',
  'deal_closing',
  'deal_overdue',
  'deal_won',
  'quote_waiting',
  'quote_expiring',
  'date_near',
] as const;
export const crmRuleTriggerSchema = z.enum(CRM_RULE_TRIGGERS);
export type CrmRuleTrigger = z.infer<typeof crmRuleTriggerSchema>;

/** The records a rule goes through, and so what its signals are about. */
export const crmRuleRecordSchema = z.enum(['company', 'person', 'opportunity', 'quote']);
export type CrmRuleRecord = z.infer<typeof crmRuleRecordSchema>;

export const CRM_RULE_ACTIONS = ['email', 'task', 'call'] as const;
export const crmRuleActionSchema = z.enum(CRM_RULE_ACTIONS);
export type CrmRuleAction = z.infer<typeof crmRuleActionSchema>;

/** Most rules a workspace can have. */
export const CRM_MAX_RULES = 20;
/** The longest period a rule can look at. */
export const CRM_RULE_MAX_DAYS = 365;

/** `POST /api/crm-signals/rules` and `PUT .../:id`: the whole rule. Options its trigger doesn't use are dropped. */
export const crmSignalRuleInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  trigger: crmRuleTriggerSchema,
  days: z.number().int().min(1).max(CRM_RULE_MAX_DAYS),
  /** Only `no_contact` has a choice: companies or people. */
  record: z.enum(['company', 'person']).nullish(),
  /** The date field of `date_near`, of companies, people or deals. */
  fieldId: z.string().nullish(),
  /** Only companies with this status (its slug). */
  companyStatus: z.string().nullish(),
  /** Only deals in this pipeline. */
  pipelineId: z.string().nullish(),
  /** Only deals and quotes worth at least this, in their own currency. */
  minAmount: z.number().int().min(0).nullish(),
  action: crmRuleActionSchema,
  /** The email's subject or the task's title; the app's own without one. */
  subject: z.string().max(200).nullish(),
  /** The email's text, under the greeting. */
  body: z.string().max(5000).nullish(),
});
export type CrmSignalRuleInput = z.infer<typeof crmSignalRuleInputSchema>;

export const crmSignalRuleSchema = crmSignalRuleInputSchema.extend({
  id: z.string(),
  record: crmRuleRecordSchema,
});
export type CrmSignalRule = z.infer<typeof crmSignalRuleSchema>;

/** How many records a rule would be about now; at most `shown` of them wait in the Inbox at a time. */
export interface CrmSignalRulePreview {
  matches: number;
  shown: number;
}

export const CRM_SIGNAL_VIEWS = ['open', 'snoozed', 'done'] as const;
export type CrmSignalView = (typeof CRM_SIGNAL_VIEWS)[number];

const crmSignalCompanySchema = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  doNotCall: z.boolean(),
});

const crmSignalPersonSchema = crmSignalCompanySchema.extend({
  firstName: z.string().nullable(),
});

export const crmSignalSchema = z.object({
  id: z.string(),
  kind: z.enum([...CRM_SIGNAL_KINDS, CRM_RULE_KIND]),
  status: z.enum(['open', 'acted', 'dismissed', 'muted', 'closed', 'expired']),
  /** What the sentence needs and the source doesn't hold. */
  facts: z.object({
    outcome: z.enum(['declined', 'expired']).optional(),
    label: z.string().nullish(),
    rating: z.number().nullish(),
    /** Usage signals: percent more or less than their usual week. */
    change: z.number().nullish(),
    /** Signals of a rule: what it looked for, and with how many days. */
    ruleId: z.string().nullish(),
    trigger: crmRuleTriggerSchema.nullish(),
    days: z.number().nullish(),
    fieldId: z.string().nullish(),
  }),
  suggestedAction: crmSignalActionSchema.nullable(),
  /** The rule that found it; null for every other kind, and once the rule is deleted. */
  rule: z
    .object({ id: z.string(), name: z.string(), subject: z.string().nullable(), body: z.string().nullable() })
    .nullish(),
  action: crmSignalActionSchema.nullable(),
  handledBy: z.string().nullable(),
  handledAt: z.string().nullable(),
  snoozedUntil: z.string().nullable(),
  raisedAt: z.string(),
  /** Null when the signal has none, or the caller may not open it. */
  company: crmSignalCompanySchema.nullable(),
  person: crmSignalPersonSchema.nullable(),
  source: z.object({
    type: z.enum(['invoice', 'sign_envelope', 'reach_message', 'desk_conversation', 'panel_project', ...crmRuleRecordSchema.options]),
    id: z.string(),
    /** What the record behind it says now; null when it is gone. */
    details: z
      .object({
        number: z.union([z.string(), z.number()]).nullish(),
        balanceDue: z.string().nullish(),
        currency: z.string().nullish(),
        dueDate: z.string().nullish(),
        title: z.string().nullish(),
        subject: z.string().nullish(),
        threadKey: z.string().nullish(),
        /** A deal's stage. */
        stage: z.string().nullish(),
        /** When a quote was sent. */
        sentAt: z.string().nullish(),
        /** The name of the date field a rule watches; `dueDate` is what it holds. */
        field: z.string().nullish(),
      })
      .nullable(),
  }),
  /** Whether the caller may act on, dismiss or snooze it. */
  canAct: z.boolean(),
});
export type CrmSignal = z.infer<typeof crmSignalSchema>;

export interface ListCrmSignalsQuery {
  view?: CrmSignalView;
  kind?: CrmSignalKind;
  /** Only what this rule found. */
  rule?: string;
  /** Only signals about companies and people the caller owns. */
  owner?: 'me';
  limit?: number;
  cursor?: string;
}
