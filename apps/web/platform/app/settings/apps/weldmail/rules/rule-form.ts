/**
 * The rule editor's form state, and its mapping from and to a `mail_rules`
 * row. The choices offered are the ones inbound mail applies
 * (`rust/crates/mail-inbound/src/rules.rs`); anything else a rule already
 * holds (made over the API) is kept as it is.
 */

import type {
  CreateMailRuleInput,
  MailRuleAction,
  MailRuleCondition,
} from '@weldsuite/app-api-client/schemas/mail-rules';
import type { MailRuleRow } from '@weldsuite/app-api-client/domains/mail-rules';

export const RULE_FIELDS = ['from', 'to', 'cc', 'subject', 'body', 'has_attachment'] as const;

export const TEXT_OPERATORS = [
  'contains',
  'not_contains',
  'equals',
  'not_equals',
  'starts_with',
  'ends_with',
] as const;

export const FLAG_OPERATORS = ['is_true', 'is_false'] as const;

/** What a person can choose a rule to do. `trash` is a move to the TRASH label. */
export const RULE_ACTIONS = [
  'add_label',
  'remove_label',
  'move_to_folder',
  'archive',
  'mark_as_read',
  'star',
  'mark_as_spam',
  'never_spam',
  'trash',
] as const;

export type ActionChoice = (typeof RULE_ACTIONS)[number] | MailRuleAction['type'];

const LABEL_ACTIONS: ReadonlySet<ActionChoice> = new Set([
  'add_label',
  'remove_label',
  'move_to_folder',
]);

export const needsLabel = (choice: ActionChoice): boolean => LABEL_ACTIONS.has(choice);

export const isFlagField = (field: MailRuleCondition['field']): boolean =>
  field === 'has_attachment' || field === 'is_spam';

export interface ConditionDraft {
  key: number;
  field: MailRuleCondition['field'];
  operator: MailRuleCondition['operator'];
  value: string;
  /** The stored condition, to send a list value back as a list. */
  original?: MailRuleCondition;
}

export interface ActionDraft {
  key: number;
  choice: ActionChoice;
  label: string;
  original?: MailRuleAction;
}

export interface RuleDraft {
  id?: string;
  name: string;
  matchType: 'all' | 'any';
  conditions: ConditionDraft[];
  actions: ActionDraft[];
  stopProcessing: boolean;
}

let nextKey = 0;
const key = () => ++nextKey;

export const emptyCondition = (from = ''): ConditionDraft => ({
  key: key(),
  field: 'from',
  operator: from ? 'equals' : 'contains',
  value: from,
});

export const emptyAction = (): ActionDraft => ({ key: key(), choice: 'add_label', label: '' });

/** A new rule; `from` fills the sender in ("Filter messages like this"). */
export function newRuleDraft(from = '', name = ''): RuleDraft {
  return {
    name,
    matchType: 'all',
    conditions: [emptyCondition(from)],
    actions: [emptyAction()],
    stopProcessing: false,
  };
}

function choiceOf(action: MailRuleAction): ActionChoice {
  return action.type === 'move_to_folder' && action.labelId === 'TRASH' ? 'trash' : action.type;
}

export function ruleDraftOf(rule: MailRuleRow): RuleDraft {
  return {
    id: rule.id,
    name: rule.name,
    matchType: rule.matchType === 'any' ? 'any' : 'all',
    conditions: rule.conditions.map((condition) => ({
      key: key(),
      field: condition.field,
      operator: condition.operator,
      value: Array.isArray(condition.value) ? condition.value.join(',') : condition.value,
      original: condition,
    })),
    actions: rule.actions.map((action) => ({
      key: key(),
      choice: choiceOf(action),
      label: needsLabel(choiceOf(action)) ? (action.labelId ?? '') : '',
      original: action,
    })),
    stopProcessing: rule.stopProcessing ?? false,
  };
}

function conditionOf({ field, operator, value, original }: ConditionDraft): MailRuleCondition {
  if (isFlagField(field)) return { field, operator, value: '' };
  const unchanged = original && Array.isArray(original.value) && original.value.join(',') === value;
  return { field, operator, value: unchanged ? original.value : value.trim() };
}

function actionOf({ choice, label, original }: ActionDraft): MailRuleAction {
  if (choice === 'trash') return { type: 'move_to_folder', labelId: 'TRASH' };
  if (needsLabel(choice)) return { type: choice, labelId: label };
  // An untouched action keeps what else it holds (an address, a template).
  if (original && original.type === choice) {
    const { labelId, folderId, templateId, ...rest } = original;
    return {
      ...rest,
      ...(labelId ? { labelId } : {}),
      ...(folderId ? { folderId } : {}),
      ...(templateId ? { templateId } : {}),
    };
  }
  return { type: choice };
}

/** The first thing missing from `draft`, as the id of its form control. */
export function invalidField(draft: RuleDraft): string | null {
  if (!draft.name.trim()) return 'rule-name';
  const condition = draft.conditions.find((c) => !isFlagField(c.field) && !c.value.trim());
  if (condition) return `rule-condition-value-${condition.key}`;
  const action = draft.actions.find((a) => needsLabel(a.choice) && !a.label);
  if (action) return `rule-action-label-${action.key}`;
  return null;
}

export function ruleInput(accountId: string, draft: RuleDraft): CreateMailRuleInput {
  return {
    accountId,
    name: draft.name.trim(),
    matchType: draft.matchType,
    conditions: draft.conditions.map(conditionOf),
    actions: draft.actions.map(actionOf),
    stopProcessing: draft.stopProcessing,
  };
}
