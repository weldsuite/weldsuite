/**
 * Canonical workflow step validation — the SINGLE source of truth for
 * "which required fields is this action still missing?".
 *
 * Both the canvas (per-node "Setup required" badge, via flow-utils) and the
 * platform editor (required-fields guidance card + publish gating) consume
 * this module, so the rules can never drift out of sync again.
 *
 * Rules are keyed on the EXACT config key each action's config form writes
 * (see apps/web/platform/components/workflow-editor/components/action-config-form.tsx).
 *
 * `labelKey` is a stable key under the i18n `actionConfigForm` namespace; the
 * host app resolves it to a translated, user-facing field label. The package
 * itself stays i18n-free.
 */

import { asText } from '@weldsuite/text';

export interface MissingField {
  /** Stable i18n key under `actionConfigForm` (e.g. 'to', 'waitDuration'). */
  labelKey: string;
}

interface RequiredRule {
  /** i18n key under `actionConfigForm` for the field's label. */
  labelKey: string;
  /** Returns true when this required field is not satisfied by the config. */
  isMissing: (config: Record<string, unknown>) => boolean;
}

/** Empty = undefined, null, blank/whitespace string. 0 and false count as present. */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

/** True for a value that coerces to a number above zero (NaN, '' and null are not). */
function isPositiveNumber(value: unknown): boolean {
  return Number(value) > 0;
}

function isEmptyArray(value: unknown): boolean {
  return !Array.isArray(value) || value.length === 0;
}

function isEmptyObject(value: unknown): boolean {
  return !value || typeof value !== 'object' || Object.keys(value as object).length === 0;
}

/** Operators that compare a single value vs. operators that don't need one. */
const NO_VALUE_OPERATORS = new Set(['isEmpty', 'isNotEmpty']);

/**
 * Required-field rules per action type. Action types that accept any config
 * (or have no required fields) are intentionally absent — they are always
 * considered "configured".
 */
export const ACTION_REQUIRED_FIELDS: Record<string, RequiredRule[]> = {
  // --- Communication -------------------------------------------------------
  send_email: [
    { labelKey: 'to', isMissing: (c) => isBlank(c.to) },
    { labelKey: 'subject', isMissing: (c) => isBlank(c.subject) },
    { labelKey: 'body', isMissing: (c) => isBlank(c.body) },
  ],
  read_email: [{ labelKey: 'emailToRead', isMissing: (c) => isBlank(c.emailId) }],
  reply_email: [
    { labelKey: 'emailToAnswer', isMissing: (c) => isBlank(c.emailId) },
    { labelKey: 'replyText', isMissing: (c) => isBlank(c.body) },
  ],
  send_notification: [
    { labelKey: 'title', isMissing: (c) => isBlank(c.title) },
    { labelKey: 'recipient', isMissing: (c) => isEmptyArray(c.userIds) },
  ],
  post_chat_message: [
    { labelKey: 'chatChannel', isMissing: (c) => isBlank(c.channelId) },
    { labelKey: 'chatMessage', isMissing: (c) => isBlank(c.message) && isBlank(c.content) },
  ],

  // --- Integration ---------------------------------------------------------
  // `method` is not required: the form pre-selects GET and the engine sends GET
  // when none is stored, so a step without one is complete.
  http_request: [{ labelKey: 'url', isMissing: (c) => isBlank(c.url) }],

  read_web_pages: [{ labelKey: 'webPages', isMissing: (c) => (Array.isArray(c.urls) ? c.urls.length === 0 : isBlank(c.urls)) }],

  // --- Connected apps ------------------------------------------------------
  // The same fields the server checks before it activates a workflow
  // (`required_fields` in rust/modules/connect/src/mvp.rs).
  'slack.post_message': [
    { labelKey: 'chatChannel', isMissing: (c) => isBlank(c.channel) },
    { labelKey: 'chatMessage', isMissing: (c) => isBlank(c.text) },
  ],
  'github.create_issue': [
    { labelKey: 'githubRepository', isMissing: (c) => isBlank(c.repo) },
    { labelKey: 'title', isMissing: (c) => isBlank(c.title) },
  ],
  'github.create_comment': [
    { labelKey: 'githubRepository', isMissing: (c) => isBlank(c.repo) },
    { labelKey: 'githubIssueNumber', isMissing: (c) => isBlank(c.issueNumber) },
    { labelKey: 'mergeComment', isMissing: (c) => isBlank(c.body) },
  ],
  'google_sheets.append_row': [
    { labelKey: 'spreadsheet', isMissing: (c) => isBlank(c.spreadsheetId) },
    { labelKey: 'columnValues', isMissing: (c) => isEmptyObject(c.columnMapping) },
  ],
  'google_sheets.update_row': [
    { labelKey: 'spreadsheet', isMissing: (c) => isBlank(c.spreadsheetId) },
    {
      labelKey: 'sheetRow',
      isMissing: (c) => isBlank(c.rowNumber) && (isBlank(c.lookupColumn) || isBlank(c.lookupValue)),
    },
    { labelKey: 'columnValues', isMissing: (c) => isEmptyObject(c.columnMapping) },
  ],
  'gmail.send_email': [
    { labelKey: 'to', isMissing: (c) => isBlank(c.to) },
    { labelKey: 'subject', isMissing: (c) => isBlank(c.subject) },
    { labelKey: 'body', isMissing: (c) => isBlank(c.body) },
  ],
  'google_calendar.create_event': [
    { labelKey: 'title', isMissing: (c) => isBlank(c.summary) },
    { labelKey: 'eventStart', isMissing: (c) => isBlank(c.startDateTime) },
    { labelKey: 'eventEnd', isMissing: (c) => isBlank(c.endDateTime) },
  ],

  // --- Data ----------------------------------------------------------------
  create_customer: [{ labelKey: 'customerName', isMissing: (c) => isBlank(c.name) }],
  create_contact: [
    {
      labelKey: 'contactNameOrEmail',
      isMissing: (c) => isBlank(c.firstName) && isBlank(c.lastName) && isBlank(c.email),
    },
  ],
  update_contact: [{ labelKey: 'contactToUpdate', isMissing: (c) => isBlank(c.contactId) }],
  create_lead: [{ labelKey: 'leadEmail', isMissing: (c) => isBlank(c.email) }],
  create_deal: [
    { labelKey: 'dealName', isMissing: (c) => isBlank(c.name) },
    { labelKey: 'dealCustomer', isMissing: (c) => isBlank(c.customerId) },
  ],
  move_deal_stage: [
    { labelKey: 'dealToMove', isMissing: (c) => isBlank(c.dealId) },
    { labelKey: 'dealStage', isMissing: (c) => isBlank(c.stageId) },
  ],
  log_activity: [{ labelKey: 'activitySubject', isMissing: (c) => isBlank(c.subject) }],
  create_task: [
    { labelKey: 'taskProject', isMissing: (c) => isBlank(c.projectId) },
    { labelKey: 'title', isMissing: (c) => isBlank(c.title) },
  ],
  // WeldBound: the address (and, to subscribe, how consent was given).
  'bound.subscribe': [
    { labelKey: 'boundEmail', isMissing: (c) => isBlank(c.email) },
    { labelKey: 'boundConsentNote', isMissing: (c) => isBlank(c.consentNote) },
  ],
  'bound.unsubscribe': [{ labelKey: 'boundEmail', isMissing: (c) => isBlank(c.email) }],
  // WeldMerge issues: the team (create) or the issue key / id (update, comment) plus what is written.
  'merge.create_issue': [
    { labelKey: 'mergeTeam', isMissing: (c) => isBlank(c.teamId) },
    { labelKey: 'title', isMissing: (c) => isBlank(c.title) },
  ],
  'merge.update_issue': [{ labelKey: 'mergeIssue', isMissing: (c) => isBlank(c.issue) }],
  // A finding is dismissed with a reason; reopening needs none.
  'merge.update_finding': [
    { labelKey: 'mergeFinding', isMissing: (c) => isBlank(c.findingId) },
    { labelKey: 'mergeFindingAction', isMissing: (c) => isBlank(c.status) },
    { labelKey: 'mergeFindingReason', isMissing: (c) => c.status === 'dismissed' && isBlank(c.resolution) },
  ],
  'merge.comment_on_issue': [
    { labelKey: 'mergeIssue', isMissing: (c) => isBlank(c.issue) },
    { labelKey: 'mergeComment', isMissing: (c) => isBlank(c.body) },
  ],
  create_record: [
    { labelKey: 'entityType', isMissing: (c) => isBlank(c.entityType) && isBlank(c.entity) },
    { labelKey: 'fields', isMissing: (c) => isEmptyObject(c.data) },
  ],
  update_record: [
    { labelKey: 'entityType', isMissing: (c) => isBlank(c.entityType) && isBlank(c.entity) },
    { labelKey: 'recordId', isMissing: (c) => isBlank(c.id) },
    { labelKey: 'fields', isMissing: (c) => isEmptyObject(c.data) },
  ],
  delete_record: [
    { labelKey: 'entityType', isMissing: (c) => isBlank(c.entityType) && isBlank(c.entity) },
    { labelKey: 'recordId', isMissing: (c) => isBlank(c.id) },
  ],
  query_data: [
    { labelKey: 'entityType', isMissing: (c) => isBlank(c.entityType) && isBlank(c.entity) },
  ],
  set_variable: [
    { labelKey: 'variableName', isMissing: (c) => isBlank(c.name) },
    { labelKey: 'value', isMissing: (c) => isBlank(c.value) },
  ],
  transform_data: [
    { labelKey: 'inputData', isMissing: (c) => isBlank(c.input) },
    { labelKey: 'transformation', isMissing: (c) => isBlank(c.transformation) },
  ],

  // --- Logic / flow control -----------------------------------------------
  condition: [
    { labelKey: 'fieldToCheck', isMissing: (c) => isBlank(c.field) },
    {
      labelKey: 'value',
      isMissing: (c) => !NO_VALUE_OPERATORS.has(asText(c.operator ?? 'eq')) && isBlank(c.value),
    },
  ],
  loop: [{ labelKey: 'itemsToIterate', isMissing: (c) => isBlank(c.items) }],
  delay: [
    {
      labelKey: 'waitDuration',
      isMissing: (c) =>
        !(Number(c.seconds) > 0 || Number(c.minutes) > 0 || Number(c.hours) > 0 || Number(c.days) > 0),
    },
  ],
  manual_step: [{ labelKey: 'manualTitle', isMissing: (c) => isBlank(c.title) }],
  log_message: [{ labelKey: 'message', isMissing: (c) => isBlank(c.message) }],

  // --- AI ------------------------------------------------------------------
  ai_agent: [
    {
      // A saved agent definition OR an inline system prompt satisfies the step.
      labelKey: 'systemPrompt',
      isMissing: (c) => isBlank(c.agentDefinitionId) && isBlank(c.systemPrompt),
    },
  ],
  // Field names match what apps/workers/workflow-worker/src/engine/actions/ai.ts
  // reads first (`prompt`; `text`/`categories`, with `input`/`labels` as
  // back-compat aliases only) — keep in sync with that file.
  ai_generate: [{ labelKey: 'prompt', isMissing: (c) => isBlank(c.prompt) }],
  ai_classify: [
    { labelKey: 'textToClassify', isMissing: (c) => isBlank(c.text) && isBlank(c.input) },
    { labelKey: 'categories', isMissing: (c) => isEmptyArray(c.categories) && isEmptyArray(c.labels) },
  ],

  // --- Helpdesk ------------------------------------------------------------
  assign_conversation: [
    { labelKey: 'assignmentStrategy', isMissing: (c) => isBlank(c.strategy) },
    {
      labelKey: 'agent',
      isMissing: (c) => c.strategy === 'specific_agent' && isBlank(c.agentId),
    },
    {
      labelKey: 'departmentId',
      isMissing: (c) => c.strategy === 'department' && isBlank(c.departmentId),
    },
  ],
  tag_conversation: [{ labelKey: 'tags', isMissing: (c) => isEmptyArray(c.tags) }],
  change_conversation_status: [
    { labelKey: 'status', isMissing: (c) => isBlank(c.status) },
    {
      labelKey: 'snoozeDuration',
      isMissing: (c) => c.status === 'snoozed' && !isPositiveNumber(c.snoozeDurationMinutes),
    },
  ],
  change_priority: [{ labelKey: 'priority', isMissing: (c) => isBlank(c.priority) }],
  send_reply: [{ labelKey: 'message', isMissing: (c) => isBlank(c.message) }],
  add_internal_note: [{ labelKey: 'noteContent', isMissing: (c) => isBlank(c.content) }],
  apply_sla: [{ labelKey: 'slaPolicyId', isMissing: (c) => isBlank(c.slaId) }],
  create_conversation: [{ labelKey: 'message', isMissing: (c) => isBlank(c.message) }],

  // --- Chat widget ---------------------------------------------------------
  send_message: [{ labelKey: 'message', isMissing: (c) => isBlank(c.message) }],
  send_choices: [
    { labelKey: 'promptMessage', isMissing: (c) => isBlank(c.message) },
    { labelKey: 'options', isMissing: (c) => !Array.isArray(c.options) || c.options.length < 2 },
  ],
  collect_input: [
    { labelKey: 'promptMessage', isMissing: (c) => isBlank(c.message) },
    { labelKey: 'fields', isMissing: (c) => isEmptyArray(c.fields) },
  ],
  collect_customer_info: [{ labelKey: 'fieldsToCollect', isMissing: (c) => isEmptyArray(c.fields) }],
};

/** Action type aliases that share another type's rules. */
const ACTION_TYPE_ALIASES: Record<string, string> = {
  email: 'send_email',
  notification: 'send_notification',
  http: 'http_request',
  webhook: 'http_request',
  api_call: 'http_request',
  if: 'condition',
  branch: 'condition',
  wait: 'delay',
  iterate: 'loop',
  assign: 'set_variable',
  transform: 'transform_data',
  query: 'query_data',
  log: 'log_message',
  debug: 'log_message',
};

/**
 * Returns the list of still-missing required fields for an action's config.
 * Empty array ⇒ the step has everything it needs to run.
 */
export function getMissingRequiredFields(
  actionType: string,
  config: Record<string, unknown> = {},
): MissingField[] {
  const resolvedType = ACTION_TYPE_ALIASES[actionType] || actionType;
  const rules = ACTION_REQUIRED_FIELDS[resolvedType];
  if (!rules) return [];
  return rules
    .filter((rule) => rule.isMissing(config || {}))
    .map((rule) => ({ labelKey: rule.labelKey }));
}

/** True when the step has no missing required fields. */
export function isStepConfigured(step: { type: string; config?: Record<string, unknown> | null }): boolean {
  return getMissingRequiredFields(step.type, step.config || {}).length === 0;
}
