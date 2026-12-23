import { describe, expect, it } from 'vitest';
import type { ChangeRequest } from '@weldsuite/app-api-client/domains/flow-approvals';
import { changeBodyFrom, changeFormFrom, changeFormSchema, emptyChangeForm } from './change-form';

const change = (planChanges: ChangeRequest['planChanges']) =>
  ({ title: 'More testing', description: null, costDelta: null, scheduleDeltaDays: null, planChanges, scopeChanges: null }) as ChangeRequest;

describe('the budgeted hours of a change', () => {
  it('go into the plan changes', () => {
    expect(changeBodyFrom({ ...emptyChangeForm(), title: 'More testing', hoursDelta: '40' }).planChanges).toEqual({ budgetedHoursDelta: 40 });
    expect(changeBodyFrom({ ...emptyChangeForm(), title: 'Less testing', hoursDelta: '-7.5' }).planChanges).toEqual({ budgetedHoursDelta: -7.5 });
  });

  it('are left out when empty or zero', () => {
    for (const hoursDelta of ['', ' ', '0']) {
      expect(changeBodyFrom({ ...emptyChangeForm(), title: 'Same', hoursDelta }).planChanges).toBeNull();
    }
  });

  it('come back into the form, and clearing them drops them', () => {
    const stored = change({ budgetedHoursDelta: 40, deliverables: [{ deliverableId: 'd1' }] });
    const form = changeFormFrom(stored);
    expect(form.hoursDelta).toBe('40');
    expect(changeFormFrom(change(null)).hoursDelta).toBe('');
    expect(changeBodyFrom({ ...form, hoursDelta: '' }, stored).planChanges).toEqual({ deliverables: [{ deliverableId: 'd1' }] });
  });

  it('must be a number', () => {
    const schema = changeFormSchema({ titleRequired: 'title', numberInvalid: 'number' });
    const result = schema.safeParse({ ...emptyChangeForm(), title: 'More testing', hoursDelta: 'a few' });
    expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([['hoursDelta', 'number']]);
  });
});
