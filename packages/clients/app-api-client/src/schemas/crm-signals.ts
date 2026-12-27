/**
 * The WeldCRM Inbox (`/api/crm-signals`, Rust backend): something that
 * happened around a person or a company, with a suggested next step. Zod 4.
 */

import { z } from 'zod';

/** What happened, in the order the settings list them. */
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

export const CRM_SIGNAL_ACTIONS = ['email', 'task', 'call', 'open'] as const;
export const crmSignalActionSchema = z.enum(CRM_SIGNAL_ACTIONS);
/** What a signal suggests and what a member did; `open` as something done is "handled in another way". */
export type CrmSignalAction = z.infer<typeof crmSignalActionSchema>;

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
  kind: crmSignalKindSchema,
  status: z.enum(['open', 'acted', 'dismissed', 'muted', 'closed', 'expired']),
  /** What the sentence needs and the source doesn't hold. */
  facts: z.object({
    outcome: z.enum(['declined', 'expired']).optional(),
    label: z.string().nullish(),
    rating: z.number().nullish(),
    /** Usage signals: percent more or less than their usual week. */
    change: z.number().nullish(),
  }),
  suggestedAction: crmSignalActionSchema.nullable(),
  action: crmSignalActionSchema.nullable(),
  handledBy: z.string().nullable(),
  handledAt: z.string().nullable(),
  snoozedUntil: z.string().nullable(),
  raisedAt: z.string(),
  /** Null when the signal has none, or the caller may not open it. */
  company: crmSignalCompanySchema.nullable(),
  person: crmSignalPersonSchema.nullable(),
  source: z.object({
    type: z.enum(['invoice', 'sign_envelope', 'reach_message', 'desk_conversation', 'panel_project']),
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
  /** Only signals about companies and people the caller owns. */
  owner?: 'me';
  limit?: number;
  cursor?: string;
}
