/**
 * The rules of the installment form and list, without React: how a value is
 * typed and checked, and how much of the price the schedule covers.
 */
import { z } from 'zod';
import type { Installment, InstallmentInput, InstallmentSchedule } from '@/lib/api/domains/weldbooks-time-billing';

/** Up to 13 digits and two decimals (`numeric(15,2)`), with a point or a comma. */
const DECIMAL = /^\d{1,13}([.,]\d{1,2})?$/;

/** A typed number as the decimal text the API reads, or null when it isn't one above zero. */
export function decimalText(text: string): string | null {
  const trimmed = text.trim();
  if (!DECIMAL.test(trimmed)) return null;
  const value = trimmed.replace(',', '.');
  return Number(value) > 0 ? value : null;
}

/** A stored decimal as a field shows it: `1500.00` reads as `1500`, `12.50` stays. */
export function fieldText(value: string | null | undefined): string {
  return value ? value.replace(/\.00$/, '') : '';
}

export interface InstallmentMessages {
  nameRequired: string;
  nameTooLong: string;
  percentageInvalid: string;
  amountInvalid: string;
  dateRequired: string;
  milestoneRequired: string;
}

export function installmentSchema(messages: InstallmentMessages) {
  return z
    .object({
      name: z.string().trim().min(1, messages.nameRequired).max(255, messages.nameTooLong),
      kind: z.enum(['percentage', 'amount']),
      percentage: z.string(),
      amount: z.string(),
      due: z.enum(['date', 'milestone']),
      dueOn: z.string(),
      milestoneId: z.string().nullable(),
    })
    .superRefine((values, ctx) => {
      const flag = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
      if (values.kind === 'percentage') {
        const percentage = decimalText(values.percentage);
        if (percentage === null || Number(percentage) > 100) flag('percentage', messages.percentageInvalid);
      } else if (decimalText(values.amount) === null) {
        flag('amount', messages.amountInvalid);
      }
      if (values.due === 'date' && !values.dueOn) flag('dueOn', messages.dateRequired);
      if (values.due === 'milestone' && !values.milestoneId) flag('milestoneId', messages.milestoneRequired);
    });
}

export type InstallmentForm = z.infer<ReturnType<typeof installmentSchema>>;

/** The form of an installment, or an empty one. Without a price a new one starts as an amount. */
export function formOf(installment: Installment | null, hasPrice: boolean): InstallmentForm {
  const byAmount = installment ? installment.amount !== null : !hasPrice;
  return {
    name: installment?.name ?? '',
    kind: byAmount ? 'amount' : 'percentage',
    percentage: fieldText(installment?.percentage),
    amount: fieldText(installment?.amount),
    due: installment?.milestoneId ? 'milestone' : 'date',
    dueOn: installment?.dueOn ?? '',
    // A removed milestone has to be chosen again.
    milestoneId: installment?.milestone?.id ?? null,
  };
}

/** The checked form as the API's body: only the chosen value and the chosen moment. */
export function inputOf(form: InstallmentForm): InstallmentInput {
  return {
    name: form.name,
    ...(form.kind === 'percentage'
      ? { percentage: decimalText(form.percentage) ?? '' }
      : { amount: decimalText(form.amount) ?? '' }),
    ...(form.due === 'date' ? { dueOn: form.dueOn } : { milestoneId: form.milestoneId ?? '' }),
  };
}

const cents = (value: string | null) => Math.round(Number(value ?? 0) * 100);

/** What the installments add up to, and how that compares with the price (null without one). */
export function coverage({ price, installments }: Pick<InstallmentSchedule, 'price' | 'installments'>) {
  const scheduled = installments.reduce((sum, row) => sum + cents(row.total), 0);
  return {
    scheduled: scheduled / 100,
    /** Above zero: not planned yet. Below zero: planned over the price. */
    left: price === null ? null : (cents(price) - scheduled) / 100,
  };
}

/** The status shown: an invoice that is still a draft is not "invoiced" to the person yet. */
export function shownStatus(row: Pick<Installment, 'status' | 'invoice'>): 'planned' | 'due' | 'draft' | 'invoiced' {
  return row.status === 'invoiced' && row.invoice?.status === 'draft' ? 'draft' : row.status;
}
