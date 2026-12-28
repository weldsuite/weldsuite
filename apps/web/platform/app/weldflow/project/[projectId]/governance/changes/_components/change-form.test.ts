import { describe, expect, it } from 'vitest';
import type { ChangeRequest } from '@weldsuite/app-api-client/domains/flow-approvals';
import { changeBodyFrom, changeFormFrom, changeFormSchema, emptyChangeForm } from './change-form';

const change = (planChanges: ChangeRequest['planChanges']) =>
  ({ title: 'More testing', description: null, costDelta: null, scheduleDeltaDays: null, planChanges, scopeChanges: null }) as ChangeRequest;

describe('the budgeted hours of a change', () => {
  it('go into the plan changes', () => {
    expect(changeBodyFrom({ ...emptyChangeForm(), title: 'More testing', hoursDelta: '40' }, 'en-US').planChanges).toEqual({ budgetedHoursDelta: 40 });
    expect(changeBodyFrom({ ...emptyChangeForm(), title: 'Less testing', hoursDelta: '-7.5' }, 'en-US').planChanges).toEqual({ budgetedHoursDelta: -7.5 });
  });

  it('are left out when empty or zero', () => {
    for (const hoursDelta of ['', ' ', '0']) {
      expect(changeBodyFrom({ ...emptyChangeForm(), title: 'Same', hoursDelta }, 'en-US').planChanges).toBeNull();
    }
  });

  it('come back into the form, and clearing them drops them', () => {
    const stored = change({ budgetedHoursDelta: 40, deliverables: [{ deliverableId: 'd1' }] });
    const form = changeFormFrom(stored, 'en-US');
    expect(form.hoursDelta).toBe('40');
    expect(changeFormFrom(change(null), 'en-US').hoursDelta).toBe('');
    expect(changeBodyFrom({ ...form, hoursDelta: '' }, 'en-US', stored).planChanges).toEqual({ deliverables: [{ deliverableId: 'd1' }] });
  });

  it('must be a number', () => {
    const schema = changeFormSchema({ titleRequired: 'title', numberInvalid: 'number' }, 'en-US');
    const result = schema.safeParse({ ...emptyChangeForm(), title: 'More testing', hoursDelta: 'a few' });
    expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([['hoursDelta', 'number']]);
  });
});

describe('the figures of a change in Dutch', () => {
  const schema = changeFormSchema({ titleRequired: 'title', numberInvalid: 'number' }, 'nl-NL');
  const typed = { ...emptyChangeForm(), title: 'Meer testen', costDelta: '1.500', hoursDelta: '7,5', scheduleDeltaDays: '3' };

  it('are read the way the page writes them', () => {
    expect(schema.safeParse(typed).success).toBe(true);
    expect(changeBodyFrom(typed, 'nl-NL')).toMatchObject({ costDelta: 1500, scheduleDeltaDays: 3, planChanges: { budgetedHoursDelta: 7.5 } });
  });

  it('survive an edit that leaves them alone', () => {
    const stored = { ...change({ budgetedHoursDelta: 7.5 }), costDelta: '1500.50', scheduleDeltaDays: 3 } as ChangeRequest;
    const form = changeFormFrom(stored, 'nl-NL');
    expect(form).toMatchObject({ costDelta: '1500,5', hoursDelta: '7,5', scheduleDeltaDays: '3' });
    expect(changeBodyFrom(form, 'nl-NL', stored)).toMatchObject({ costDelta: 1500.5, scheduleDeltaDays: 3, planChanges: { budgetedHoursDelta: 7.5 } });
  });
});
