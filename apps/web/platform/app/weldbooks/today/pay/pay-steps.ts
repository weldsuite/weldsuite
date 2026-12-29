/** Paying this week's bills as steps: what waits for this person's yes, what can be paid, and what is on its way. */
import { batchStatus, isSelectable } from '@/app/weldbooks/purchases/pay/pay-model';
import type { Bill } from '@/lib/api/domains/weldbooks';
import type { PaymentBatch } from '@/lib/api/domains/weldbooks-receipts';

/** Bills due within this many days, or late, are this week's. */
const DAYS = 7;

export type PayStep =
  /** Somebody else wants to pay this, and asks for a second yes. */
  | { kind: 'approve'; batch: PaymentBatch }
  | { kind: 'pay'; bills: Bill[] }
  /** The file is made; the bank does not have it yet. */
  | { kind: 'file'; batch: PaymentBatch }
  /** Waits for somebody else. */
  | { kind: 'waiting'; batch: PaymentBatch }
  | { kind: 'done' };

function plusDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** What is due this week or late, and can go in a file. */
export function dueThisWeek(
  bills: readonly Bill[],
  today: string,
  pending: ReadonlyMap<string, unknown>,
  ibanOf: ReadonlyMap<string, string | null>,
): Bill[] {
  const until = plusDays(today, DAYS);
  return bills.filter((bill) => (bill.dueDate ?? '').slice(0, 10) <= until && isSelectable(bill, pending, ibanOf));
}

/** The bills of suppliers who get `from` or more together need two people; they go in a file of their own, so the rest does not wait. */
export function splitForTwo(bills: readonly Bill[], from: number | null): { alone: Bill[]; two: Bill[] } {
  if (from === null) return { alone: [...bills], two: [] };
  const paid = new Map<string, number>();
  for (const bill of bills) paid.set(bill.contactId, (paid.get(bill.contactId) ?? 0) + Math.round(Number(bill.balanceDue ?? 0) * 100));
  const needsTwo = (bill: Bill) => (paid.get(bill.contactId) ?? 0) >= Math.round(from * 100);
  return { alone: bills.filter((bill) => !needsTwo(bill)), two: bills.filter(needsTwo) };
}

/** Whether `userId` already said yes to this batch. */
export function saidYes(batch: Pick<PaymentBatch, 'createdBy' | 'approvals'>, userId: string | null): boolean {
  return batch.createdBy === userId || (batch.approvals ?? []).some((approval) => approval.userId === userId);
}

export function paySteps(input: {
  batches: readonly PaymentBatch[];
  bills: Bill[];
  userId: string | null;
  mayApprove: boolean;
  mayPay: boolean;
}): PayStep[] {
  const waiting = input.batches.filter((batch) => batchStatus(batch) === 'waiting');
  const mine = (batch: PaymentBatch) => input.mayApprove && !saidYes(batch, input.userId);
  const steps: PayStep[] = waiting.filter(mine).map((batch) => ({ kind: 'approve', batch }));
  if (input.mayPay && input.bills.length > 0) steps.push({ kind: 'pay', bills: input.bills });
  for (const batch of input.batches) {
    if (batchStatus(batch) === 'exported' && batch.paidBillCount === 0) steps.push({ kind: 'file', batch });
  }
  steps.push(...waiting.filter((batch) => !mine(batch)).map((batch) => ({ kind: 'waiting' as const, batch })));
  return steps.length > 0 ? steps : [{ kind: 'done' }];
}

export function payStepKey(step: PayStep): string {
  return 'batch' in step ? `${step.kind}:${step.batch.id}` : step.kind;
}

export interface PayRow {
  billId: string;
  who: string;
  number: string;
  amount: string;
  /** Who has to say yes, and who did. */
  yes: Array<{ userId: string | null; said: boolean }>;
  /** The step this bill is part of. */
  step: string;
}

/** Every bill on the page with who says yes to it. `null` stands for the second person nobody knows yet. */
export function payRows(steps: readonly PayStep[], from: number | null, userId: string | null): PayRow[] {
  return steps.flatMap((step) => {
    if (step.kind === 'done') return [];
    if (step.kind === 'pay') {
      const two = new Set(splitForTwo(step.bills, from).two.map((bill) => bill.id));
      return step.bills.map((bill) => ({
        billId: bill.id,
        who: bill.contactName ?? '—',
        number: bill.externalReference ?? bill.billNumber ?? '',
        amount: bill.balanceDue ?? '0',
        yes: [{ userId, said: false }, ...(two.has(bill.id) ? [{ userId: null, said: false }] : [])],
        step: 'pay',
      }));
    }
    const said = (step.batch.approvals ?? []).map((approval) => ({ userId: approval.userId, said: true }));
    const missing = Math.max(0, (step.batch.requiredApprovals ?? 0) - said.length);
    const second = step.kind === 'approve' ? userId : null;
    return step.batch.bills.map((bill) => ({
      billId: bill.billId,
      who: bill.contactName ?? '—',
      number: bill.externalReference ?? bill.billNumber ?? '',
      amount: bill.amount,
      yes: [...said, ...Array.from({ length: missing }, () => ({ userId: second, said: false }))],
      step: payStepKey(step),
    }));
  });
}
