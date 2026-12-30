import { describe, expect, it } from 'vitest';
import { crmSignalRuleInputSchema, CRM_RULE_TRIGGERS } from '@weldsuite/app-api-client/schemas/crm-signals';
import { emptyRuleForm, ruleFormOf, ruleInput, ruleProblems, withTrigger } from './rule-form';

describe('the rule form', () => {
  it('starts every rule with something the API accepts', () => {
    for (const trigger of CRM_RULE_TRIGGERS) {
      const form = { ...emptyRuleForm(trigger), fieldId: 'cf_1' };
      expect(ruleProblems(form)).toEqual([]);
      expect(crmSignalRuleInputSchema.safeParse(ruleInput(form, 'Name')).success).toBe(true);
    }
  });

  it('says what is missing, in the order of the form', () => {
    expect(ruleProblems({ ...emptyRuleForm('date_near'), days: undefined, name: ' ' })).toEqual(['fieldId', 'days', 'name']);
    expect(ruleProblems({ ...emptyRuleForm('deal_stuck'), days: 366, minAmount: 1.5 })).toEqual(['days', 'minAmount']);
  });

  it('drops the old filters with another trigger, and keeps a typed name', () => {
    const deals = { ...emptyRuleForm('deal_stuck'), name: 'Mine', pipelineId: 'pip_1', minAmount: 100 };
    const next = withTrigger(deals, 'no_contact');
    expect(next).toMatchObject({ name: 'Mine', days: 30, pipelineId: undefined, minAmount: undefined });
  });

  it('gives back the rule it was opened with', () => {
    const rule = { ...ruleInput({ ...emptyRuleForm('no_contact'), record: 'person' as const, subject: 'Hi' }, 'Quiet'), id: 'crul_1', record: 'person' as const };
    expect({ ...ruleInput(ruleFormOf(rule), 'Other'), id: 'crul_1' }).toEqual(rule);
  });
});
