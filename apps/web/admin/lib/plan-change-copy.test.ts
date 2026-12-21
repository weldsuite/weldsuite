import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { PaidFormState } from './plan-change';
import { problemField } from './plan-change';
import {
  compProblemMessage,
  compSubmission,
  paidBlockMessage,
  paidProblemMessage,
  paidSubmission,
  planRefusalMessage,
} from './plan-change-copy';

const d = en.admin.mollieBilling.planDialog;
const range = { min: 3, max: 10 };
const open = { min: 3, max: null };

describe('paidBlockMessage', () => {
  it('says why the paid plan can’t be changed', () => {
    expect(paidBlockMessage(d, 'not_paying')).toBe(d.paidBlocked.notPaying);
    expect(paidBlockMessage(d, 'past_due')).toBe(d.paidBlocked.pastDue);
    expect(paidBlockMessage(d, 'comped')).toBe(d.paidBlocked.comped);
  });
});

describe('paidProblemMessage', () => {
  it('has a message for every problem, with the range filled in', () => {
    expect(paidProblemMessage(d, 'plan', range)).toBe(d.errors.plan);
    expect(paidProblemMessage(d, 'seats', range)).toBe(d.errors.seats);
    expect(paidProblemMessage(d, 'too_few_seats', range)).toBe(
      'It needs at least 3 seats for the members and open invitations it has.',
    );
    expect(paidProblemMessage(d, 'too_many_seats', range)).toBe('This plan allows at most 10 seats.');
    expect(paidProblemMessage(d, 'too_many_seats', open)).toBe('This plan allows at most 3 seats.');
    expect(paidProblemMessage(d, 'price', range)).toBe(d.errors.price);
    expect(paidProblemMessage(d, 'price_too_high', range)).toBe('A seat can cost at most €10,000.00.');
    expect(paidProblemMessage(d, 'unchanged', range)).toBe(d.errors.unchanged);
  });
});

describe('compProblemMessage', () => {
  it('has a message for every problem', () => {
    expect(compProblemMessage(d, 'plan', range)).toBe(d.errors.plan);
    expect(compProblemMessage(d, 'seats', range)).toBe(d.errors.seats);
    expect(compProblemMessage(d, 'too_few_seats', range)).toContain('at least 3 seats');
    expect(compProblemMessage(d, 'too_many_seats', range)).toBe('This plan allows at most 10 seats.');
    expect(compProblemMessage(d, 'too_many_seats', open)).toBe('This plan allows at most 3 seats.');
    expect(compProblemMessage(d, 'until', range)).toBe(d.errors.until);
  });
});

describe('planRefusalMessage', () => {
  const refuse = (code: string, details?: unknown) => planRefusalMessage(d, { code, details }, 'server text');

  it('puts each refusal code in the console’s language', () => {
    expect(refuse('NOT_PAYING')).toBe(d.paidBlocked.notPaying);
    expect(refuse('PAST_DUE')).toBe(d.paidBlocked.pastDue);
    expect(refuse('COMPED')).toBe(d.paidBlocked.comped);
    expect(refuse('NOT_EUR')).toBe(d.errors.notEur);
    expect(refuse('NO_PLAN')).toBe(d.errors.planUnavailable);
    expect(refuse('FREE_PLAN')).toBe(d.errors.planUnavailable);
    expect(refuse('PLAN_NOT_EUR')).toBe(d.errors.planUnavailable);
    expect(refuse('PRICE')).toBe('A seat can cost at most €10,000.00.');
    expect(refuse('UNCHANGED')).toBe(d.errors.unchanged);
    expect(refuse('NOT_FOUND')).toBe(d.errors.notFound);
  });

  it('fills the seat range the server sends, and falls back to its text', () => {
    expect(refuse('SEATS', { min: 2, max: 10 })).toBe('Pick between 2 and 10 seats.');
    expect(refuse('SEATS', { min: 2 })).toContain('at least 2 seats');
    expect(refuse('SEATS', { min: 2, max: null })).toContain('at least 2 seats');
    expect(refuse('SEATS')).toBe('server text');
    expect(refuse('SEATS', { min: 'two' })).toBe('server text');
    expect(refuse('SOMETHING_NEW')).toBe('server text');
  });

  it('reads in Dutch too', () => {
    const dutch = nl.admin.mollieBilling.planDialog;
    expect(planRefusalMessage(dutch, { code: 'PAST_DUE' }, 'x')).toBe(dutch.paidBlocked.pastDue);
  });
});

describe('problemField', () => {
  it('puts each problem under its field', () => {
    expect(problemField('seats')).toBe('seats');
    expect(problemField('too_few_seats')).toBe('seats');
    expect(problemField('too_many_seats')).toBe('seats');
    expect(problemField('price')).toBe('price');
    expect(problemField('price_too_high')).toBe('price');
    expect(problemField('until')).toBe('until');
    expect(problemField('plan')).toBeNull();
    expect(problemField('unchanged')).toBeNull();
    expect(problemField(null)).toBeNull();
  });
});

describe('paidSubmission', () => {
  const state = (over: Partial<PaidFormState> = {}): PaidFormState => ({
    problem: null,
    plan: null,
    seats: 4,
    cents: 1900,
    listPrice: 4000,
    total: 7600,
    maxSeats: 10,
    minSeats: 3,
    ...over,
  });

  it('sends the seats and seat price of a valid form', () => {
    expect(paidSubmission(d, state(), null, range)).toEqual({ ok: true, seats: 4, unitAmount: 1900 });
  });

  it('refuses a blocked workspace, or one without a Mollie account', () => {
    expect(paidSubmission(d, state(), 'past_due', range)).toEqual({ ok: false, error: d.paidBlocked.pastDue, focus: null });
    expect(paidSubmission(d, null, null, range)).toEqual({ ok: false, error: d.paidBlocked.notPaying, focus: null });
  });

  it('refuses a problem and focuses its field', () => {
    expect(paidSubmission(d, state({ problem: 'too_many_seats' }), null, range)).toEqual({
      ok: false,
      error: 'This plan allows at most 10 seats.',
      focus: 'seats',
    });
    expect(paidSubmission(d, state({ problem: 'unchanged' }), null, range)).toEqual({
      ok: false,
      error: d.errors.unchanged,
      focus: null,
    });
    expect(paidSubmission(d, state({ cents: null }), null, range)).toEqual({ ok: false, error: d.errors.price, focus: 'price' });
  });
});

describe('compSubmission', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const input = { planId: 'plan_business', seats: '5', until: '2027-06-30', withPlan: true };

  it('sends the plan, seats and end date', () => {
    expect(compSubmission(d, null, range, input, now)).toEqual({
      ok: true,
      planId: 'plan_business',
      seats: 5,
      until: '2027-06-30',
    });
  });

  it('sends no plan or seats for a workspace that keeps its paid plan, and no date for an open comp', () => {
    expect(compSubmission(d, null, range, { ...input, withPlan: false, until: ' ' }, now)).toEqual({
      ok: true,
      planId: null,
      seats: null,
      until: null,
    });
  });

  it('refuses a problem and focuses its field', () => {
    expect(compSubmission(d, 'until', range, input, now)).toEqual({ ok: false, error: d.errors.until, focus: 'until' });
    expect(compSubmission(d, 'plan', range, input, now)).toEqual({ ok: false, error: d.errors.plan, focus: null });
  });
});
