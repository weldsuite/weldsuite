import { describe, expect, it } from 'vitest';
import type { ForecastEvent } from '@/lib/api/domains/weldbooks-assistant';
import { addMonths, balances, inOrder, largestCustomer, lowest, otherStarts, payLate, planEvents, verdict, type Plan } from './look-ahead';

const event = (date: string, amount: string, more: Partial<ForecastEvent> = {}): ForecastEvent => ({
  date,
  amount,
  kind: 'bill',
  label: 'Someone',
  id: null,
  contactId: null,
  ...more,
});
const wage: Plan = { kind: 'monthly', amount: '-3900.00', estimated: true, from: '2027-01-31', label: 'New colleague' };

describe('the look ahead', () => {
  it('counts every day and finds the lowest', () => {
    const days = balances('100.10', '2027-01-30', '2027-02-02', [event('2027-01-31', '-90.20'), event('2027-02-02', '50')]);
    expect(days.map((day) => day.balance)).toEqual([100.1, 9.9, 9.9, 59.9]);
    expect(lowest(days)).toEqual({ date: '2027-01-31', balance: 9.9 });
  });

  it('adds a plan every month, on the last day of a short month', () => {
    expect(planEvents(wage, '2027-04-15').map((item) => item.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(planEvents({ ...wage, kind: 'once' }, '2027-04-15')).toHaveLength(1);
    expect(planEvents(null, '2027-04-15')).toEqual([]);
    expect(addMonths('2026-12-29', 2)).toBe('2027-02-28');
  });

  it('moves only the invoices of the customer who is late', () => {
    const events = [
      event('2027-01-10', '10', { kind: 'invoice', contactId: 'a' }),
      event('2027-01-11', '10', { kind: 'invoice', contactId: 'b' }),
      event('2027-01-12', '-10', { contactId: 'a' }),
    ];
    const late = { kind: 'late', contactId: 'a', customer: 'A', days: 30, label: '' } as const;
    expect(payLate(events, late).map((item) => item.date)).toEqual(['2027-02-09', '2027-01-11', '2027-01-12']);
    expect(payLate(events, { ...late, contactId: null }).map((item) => item.date)).toEqual(['2027-02-09', '2027-02-10', '2027-01-12']);
    expect(inOrder(payLate(events, late), '2027-01-31').map((item) => item.contactId)).toEqual(['b', 'a']);
  });

  it('says what the lowest day means', () => {
    expect(verdict(-1, null)).toBe('short');
    expect(verdict(4000, 5000)).toBe('tight');
    expect(verdict(4000, null)).toBe('enough');
  });

  it('offers other months, and the customer who owes the most', () => {
    expect(otherStarts('2027-02-01', '2027-03-01')).toEqual(['2027-02-01', '2027-04-01']);
    const owes = (contactId: string, amount: string) => event('2027-01-10', amount, { kind: 'invoice', contactId, label: contactId });
    expect(largestCustomer([owes('a', '50'), owes('b', '60'), owes('a', '20')])).toEqual({ contactId: 'a', name: 'a' });
    expect(largestCustomer([event('2027-01-10', '-5')])).toBeNull();
  });
});
