import { describe, expect, it } from 'vitest';
import type { Bill } from '@/lib/api/domains/weldbooks';
import type { PaymentBatch } from '@/lib/api/domains/weldbooks-receipts';
import { dueThisWeek, payRows, payStepKey, paySteps, splitForTwo } from './pay-steps';

const bill = (id: string, contactId: string, balanceDue: string, dueDate = '2027-01-10') =>
  ({ id, contactId, contactName: contactId, balanceDue, dueDate, billNumber: id }) as Bill;
const batch = (over: Partial<PaymentBatch>) =>
  ({ id: 'b1', status: 'waiting', createdBy: 'sophie', billCount: 1, paidBillCount: 0, requiredApprovals: 2, approvals: [{ userId: 'sophie', at: '' }], bills: [{ billId: 'x', amount: '1452.00' }], held: [], ...over }) as PaymentBatch;

describe('dueThisWeek', () => {
  it('takes what is late or due within a week, and can go in a file', () => {
    const bills = [bill('late', 'a', '1', '2026-12-01'), bill('soon', 'a', '1', '2027-01-18'), bill('later', 'a', '1', '2027-01-19'), bill('busy', 'a', '1'), bill('noIban', 'c', '1')];
    expect(dueThisWeek(bills, '2027-01-11', new Map([['busy', {}]]), new Map([['c', null]])).map((b) => b.id)).toEqual(['late', 'soon']);
  });
});

describe('splitForTwo', () => {
  it('counts the bills of one supplier together', () => {
    const { alone, two } = splitForTwo([bill('1', 'a', '600.00'), bill('2', 'a', '400.00'), bill('3', 'b', '999.99')], 1000);
    expect(two.map((b) => b.id)).toEqual(['1', '2']);
    expect(alone.map((b) => b.id)).toEqual(['3']);
  });
  it('asks nobody when no amount is set', () => {
    expect(splitForTwo([bill('1', 'a', '9999')], null).two).toEqual([]);
  });
});

describe('paySteps', () => {
  const base = { bills: [bill('1', 'a', '10')], mayApprove: true, mayPay: true };
  it('asks somebody else for the second yes, first of all', () => {
    expect(paySteps({ ...base, batches: [batch({})], userId: 'ann' }).map(payStepKey)).toEqual(['approve:b1', 'pay']);
  });
  it('lets the person who made it wait', () => {
    expect(paySteps({ ...base, batches: [batch({})], userId: 'sophie' }).map(payStepKey)).toEqual(['pay', 'waiting:b1']);
  });
  it('gives the file until the bank paid some of it', () => {
    const file = batch({ status: 'exported' });
    expect(paySteps({ ...base, bills: [], batches: [file], userId: 'ann' }).map(payStepKey)).toEqual(['file:b1']);
    expect(paySteps({ ...base, bills: [], batches: [{ ...file, paidBillCount: 1, billCount: 2 }], userId: 'ann' }).map(payStepKey)).toEqual(['done']);
  });
});

it('shows who said yes and who still has to', () => {
  const rows = payRows([{ kind: 'approve', batch: batch({}) }, { kind: 'pay', bills: [bill('1', 'a', '10'), bill('2', 'b', '2000')] }], 1000, 'ann');
  expect(rows.map((row) => row.yes)).toEqual([
    [{ userId: 'sophie', said: true }, { userId: 'ann', said: false }],
    [{ userId: 'ann', said: false }],
    [{ userId: 'ann', said: false }, { userId: null, said: false }],
  ]);
});
