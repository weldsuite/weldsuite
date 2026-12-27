import { describe, expect, it } from 'vitest';
import type { Installment } from '@/lib/api/domains/weldbooks-time-billing';
import { coverage, decimalText, fieldText, formOf, inputOf, installmentSchema, shownStatus } from './installments';

const messages = {
  nameRequired: 'name',
  nameTooLong: 'long',
  percentageInvalid: 'percentage',
  amountInvalid: 'amount',
  dateRequired: 'date',
  milestoneRequired: 'milestone',
};

const installment = (over: Partial<Installment> = {}): Installment => ({
  id: 'pin_1',
  name: 'Start',
  amount: null,
  percentage: '30.00',
  total: '3000.00',
  dueOn: '2026-05-01',
  milestoneId: null,
  milestone: null,
  status: 'planned',
  invoice: null,
  blockedReason: null,
  ...over,
});

describe('the installment form', () => {
  it('reads a number typed with a point or a comma, and nothing else', () => {
    expect(decimalText(' 12,5 ')).toBe('12.5');
    expect(decimalText('1500')).toBe('1500');
    for (const text of ['', '0', '0,00', '-5', '1.234,50', '1.005', '30%']) expect(decimalText(text)).toBeNull();
    expect(fieldText('1500.00')).toBe('1500');
    expect(fieldText('12.50')).toBe('12.50');
    expect(fieldText(null)).toBe('');
  });

  it('asks for the chosen value and the chosen moment only', () => {
    const schema = installmentSchema(messages);
    const paths = (form: unknown) => schema.safeParse(form).error?.issues.map((issue) => issue.path[0]) ?? [];
    const empty = formOf(null, true);
    expect(paths(empty)).toEqual(['name', 'percentage', 'dueOn']);
    expect(paths({ ...empty, name: 'Start', kind: 'amount', due: 'milestone' })).toEqual(['amount', 'milestoneId']);
    expect(paths({ ...empty, name: 'Start', percentage: '100,01', dueOn: '2026-05-01' })).toEqual(['percentage']);
    expect(paths({ ...empty, name: 'Start', percentage: '100', dueOn: '2026-05-01' })).toEqual([]);
  });

  it('sends one value and one moment, whatever is left in the other fields', () => {
    const form = formOf(installment(), true);
    expect(inputOf({ ...form, amount: '10' })).toEqual({ name: 'Start', percentage: '30', dueOn: '2026-05-01' });
    expect(inputOf({ ...form, kind: 'amount', amount: '2500,50', due: 'milestone', milestoneId: 'mil_1' })).toEqual({
      name: 'Start',
      amount: '2500.50',
      milestoneId: 'mil_1',
    });
  });

  it('starts a new one as an amount while the project has no price', () => {
    expect(formOf(null, false).kind).toBe('amount');
    expect(formOf(null, true).kind).toBe('percentage');
  });

  it('asks for another milestone when the planned one was removed', () => {
    const form = formOf(installment({ dueOn: null, milestoneId: 'mil_gone' }), true);
    expect(form).toMatchObject({ due: 'milestone', milestoneId: null });
  });
});

describe('the installment list', () => {
  it('says what of the price is not planned, or is planned over it', () => {
    const installments = [installment(), installment({ total: '0.10' }), installment({ total: null })];
    expect(coverage({ price: '10000.00', installments })).toEqual({ scheduled: 3000.1, left: 6999.9 });
    expect(coverage({ price: '1000.00', installments }).left).toBe(-2000.1);
    expect(coverage({ price: null, installments }).left).toBeNull();
  });

  it('calls an installment invoiced only once its invoice is no draft any more', () => {
    const invoice = { id: 'inv_1', invoiceNumber: null, status: 'draft' };
    expect(shownStatus({ status: 'invoiced', invoice })).toBe('draft');
    expect(shownStatus({ status: 'invoiced', invoice: { ...invoice, status: 'sent' } })).toBe('invoiced');
    expect(shownStatus({ status: 'due', invoice: null })).toBe('due');
  });
});
