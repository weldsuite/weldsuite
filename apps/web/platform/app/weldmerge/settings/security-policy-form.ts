/**
 * The security policy form: how the saved policy becomes form values (lists
 * as one entry per line, days as numbers) and back into the `PUT
 * /security/settings` body.
 */

import { z } from 'zod';
import {
  MERGE_FINDING_KINDS,
  MERGE_LICENCE_MODES,
  MERGE_SEVERITIES,
  type MergeSecuritySettings,
  type MergeSeverity,
  type UpdateMergeSecuritySettingsInput,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';

/** The severities a threshold can be (a finding of `unknown` severity never trips one). */
export const THRESHOLD_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const satisfies readonly MergeSeverity[];
export const SLA_SEVERITIES = THRESHOLD_SEVERITIES;
export type SlaSeverity = (typeof SLA_SEVERITIES)[number];

/** `autoIssueSeverity` while it is off. */
export const AUTO_ISSUE_OFF = 'off';
/** `autoIssueTeamId` while the issue goes to the repository's team. */
export const AUTO_ISSUE_REPOSITORY_TEAM = '';

/**
 * The form's values: lists as one entry per line (globs, rule ids, SPDX ids),
 * days as numbers. Input and output of `policyFormSchema` are the same shape.
 */
export type PolicyFormValues = z.infer<ReturnType<typeof policyFormSchema>>;

/** Entries of a textarea: one per line, trimmed, blanks and repeats dropped. */
export function parseLines(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '') seen.add(trimmed);
  }
  return [...seen];
}

const SPDX_ID = /^[A-Za-z0-9.+-]{1,64}$/;
const MAX_ITEMS = 100;
const MAX_GLOB = 200;

export interface PolicyFormMessages {
  tooManyItems: string;
  itemTooLong: string;
  /** `{id}` is the offending licence id. */
  invalidLicence: string;
}

function lines(messages: PolicyFormMessages, check?: (item: string) => string | null) {
  return z.string().superRefine((text, ctx) => {
    const items = parseLines(text);
    if (items.length > MAX_ITEMS) ctx.addIssue({ code: 'custom', message: messages.tooManyItems });
    for (const item of items) {
      if (item.length > MAX_GLOB) {
        ctx.addIssue({ code: 'custom', message: messages.itemTooLong });
        return;
      }
      const problem = check?.(item);
      if (problem) {
        ctx.addIssue({ code: 'custom', message: problem });
        return;
      }
    }
  });
}

/** The validation of the form, with its messages already translated. */
export function policyFormSchema(messages: PolicyFormMessages) {
  const licenceLines = lines(messages, (id) => (SPDX_ID.test(id) ? null : messages.invalidLicence.replace('{id}', id)));
  const days = z.number().int().min(1).max(3650).optional();
  return z.object({
    prScans: z.boolean(),
    prFailSeverity: z.enum(MERGE_SEVERITIES),
    failOnError: z.boolean(),
    scanForkPullRequests: z.boolean(),
    ignoreDevDependenciesInPr: z.boolean(),
    allRepositories: z.boolean(),
    enabledKinds: z.array(z.enum(MERGE_FINDING_KINDS)),
    ignorePaths: lines(messages),
    disabledRules: lines(messages),
    licenceMode: z.enum(MERGE_LICENCE_MODES),
    licenceAllow: licenceLines,
    licenceDeny: licenceLines,
    autoIssueSeverity: z.union([z.literal(AUTO_ISSUE_OFF), z.enum(MERGE_SEVERITIES)]),
    autoIssueTeamId: z.string(),
    sla: z.object({ critical: days, high: days, medium: days, low: days }),
    storeSnippets: z.boolean(),
  });
}

const toText = (items: readonly string[]) => items.join('\n');

export function settingsToForm(settings: MergeSecuritySettings): PolicyFormValues {
  return {
    prScans: settings.prScans,
    prFailSeverity: settings.prFailSeverity,
    failOnError: settings.failOnError,
    scanForkPullRequests: settings.scanForkPullRequests,
    ignoreDevDependenciesInPr: settings.ignoreDevDependenciesInPr,
    allRepositories: settings.allRepositories,
    enabledKinds: settings.enabledKinds,
    ignorePaths: toText(settings.ignorePaths),
    disabledRules: toText(settings.disabledRules),
    licenceMode: settings.licenceMode,
    licenceAllow: toText(settings.licenceAllow),
    licenceDeny: toText(settings.licenceDeny),
    autoIssueSeverity: settings.autoIssueSeverity ?? AUTO_ISSUE_OFF,
    autoIssueTeamId: settings.autoIssueTeamId ?? AUTO_ISSUE_REPOSITORY_TEAM,
    sla: {
      critical: settings.slaDays.critical ?? undefined,
      high: settings.slaDays.high ?? undefined,
      medium: settings.slaDays.medium ?? undefined,
      low: settings.slaDays.low ?? undefined,
    },
    storeSnippets: settings.storeSnippets,
  };
}

/** The `PUT` body for the form: the whole policy, so a field cleared in the form is cleared on the server. */
export function formToInput(values: PolicyFormValues): UpdateMergeSecuritySettingsInput {
  return {
    prScans: values.prScans,
    prFailSeverity: values.prFailSeverity,
    failOnError: values.failOnError,
    scanForkPullRequests: values.scanForkPullRequests,
    ignoreDevDependenciesInPr: values.ignoreDevDependenciesInPr,
    allRepositories: values.allRepositories,
    enabledKinds: values.enabledKinds,
    ignorePaths: parseLines(values.ignorePaths),
    disabledRules: parseLines(values.disabledRules),
    licenceMode: values.licenceMode,
    licenceAllow: parseLines(values.licenceAllow),
    licenceDeny: parseLines(values.licenceDeny),
    autoIssueSeverity: values.autoIssueSeverity === AUTO_ISSUE_OFF ? null : values.autoIssueSeverity,
    autoIssueTeamId: values.autoIssueTeamId === AUTO_ISSUE_REPOSITORY_TEAM ? null : values.autoIssueTeamId,
    slaDays: {
      critical: values.sla.critical ?? null,
      high: values.sla.high ?? null,
      medium: values.sla.medium ?? null,
      low: values.sla.low ?? null,
    },
    storeSnippets: values.storeSnippets,
  };
}
