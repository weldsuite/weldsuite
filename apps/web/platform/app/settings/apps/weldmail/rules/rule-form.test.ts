import { describe, expect, it } from 'vitest';
import type { MailRuleRow } from '@weldsuite/app-api-client/domains/mail-rules';
import { invalidField, newRuleDraft, ruleDraftOf, ruleInput } from './rule-form';

const rule = (patch: Partial<MailRuleRow>) =>
  ({ id: 'r1', name: 'R', matchType: 'all', stopProcessing: false, ...patch }) as MailRuleRow;

describe('rule form', () => {
  it('fills the sender of a new rule in', () => {
    const draft = newRuleDraft('a@b.test', 'Mail from a@b.test');
    draft.actions[0].choice = 'archive';
    expect(ruleInput('acc', draft)).toEqual({
      accountId: 'acc',
      name: 'Mail from a@b.test',
      matchType: 'all',
      conditions: [{ field: 'from', operator: 'equals', value: 'a@b.test' }],
      actions: [{ type: 'archive' }],
      stopProcessing: false,
    });
  });

  it('names the first control still to be filled in', () => {
    const draft = newRuleDraft();
    expect(invalidField(draft)).toBe('rule-name');
    draft.name = 'R';
    expect(invalidField(draft)).toBe(`rule-condition-value-${draft.conditions[0].key}`);
    draft.conditions[0].value = 'x';
    expect(invalidField(draft)).toBe(`rule-action-label-${draft.actions[0].key}`);
    draft.actions[0].label = 'Clients';
    expect(invalidField(draft)).toBeNull();
  });

  it('saves "move to trash" as a move to the TRASH label and reads it back', () => {
    const draft = ruleDraftOf(
      rule({
        conditions: [{ field: 'has_attachment', operator: 'is_true', value: '' }],
        actions: [{ type: 'move_to_folder', labelId: 'TRASH' }],
      }),
    );
    expect(draft.actions[0].choice).toBe('trash');
    expect(ruleInput('acc', draft).actions).toEqual([{ type: 'move_to_folder', labelId: 'TRASH' }]);
  });

  it('keeps what a rule made elsewhere holds', () => {
    const conditions = [{ field: 'from', operator: 'contains', value: ['a', 'b'] }] as const;
    const draft = ruleDraftOf(
      rule({
        conditions: conditions.map((c) => ({ ...c, value: [...c.value] })),
        actions: [{ type: 'forward_to', email: 'x@y.test', labelId: null }],
      }),
    );
    const input = ruleInput('acc', draft);
    expect(input.conditions[0].value).toEqual(['a', 'b']);
    expect(input.actions).toEqual([{ type: 'forward_to', email: 'x@y.test' }]);
  });
});
