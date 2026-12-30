/** The VAT return as steps: what is due, what is still open in the period, sales in the EU, and filing it. */
import { canFileVatReturn, VAT_BOXES } from '@/components/objects/vat-return/vat-return-model';
import type { VatReturn } from '@/lib/api/domains/weldbooks';
import { boxAmount, vatReportForm, type VatReportCountry } from '@/lib/weldbooks/vat-report';
import { VAT_CHECK_KEYS, type VatCheck, type VatCheckKey, type VatChecks } from '@/lib/api/domains/weldbooks-questions';

export type VatStep =
  | { kind: 'total'; box: 'r5g' }
  | { kind: 'check'; key: VatCheckKey; check: VatCheck; box: string }
  | { kind: 'euSales'; box: 'r3b' }
  | { kind: 'file'; box: 'r5g' }
  /** Filed, sent, or waiting: nothing left to decide. */
  | { kind: 'done'; box: 'r5g' };

/** The box each check can change: money that comes in changes the VAT due, the rest the VAT that comes back. */
const CHECK_BOX: Record<VatCheckKey, string> = {
  unprocessed_bank_lines: 'r5b',
  unbooked_documents: 'r5b',
  missing_receipts: 'r5b',
  possible_duplicates: 'r5b',
  draft_invoices_in_period: 'r5a',
  open_transfers: 'r5b',
};

export function amountOf(vr: Pick<VatReturn, 'rubrieken'>, box: string): number {
  return Number(vr.rubrieken?.[box] ?? 0);
}

export function vatSteps(vr: Pick<VatReturn, 'status' | 'rubrieken'>, checks: Partial<VatChecks> | undefined): VatStep[] {
  if (!canFileVatReturn(vr.status)) return [{ kind: 'done', box: 'r5g' }];
  const steps: VatStep[] = [{ kind: 'total', box: 'r5g' }];
  for (const key of VAT_CHECK_KEYS) {
    const check = checks?.[key];
    if (check && check.count > 0 && !check.restricted) steps.push({ kind: 'check', key, check, box: CHECK_BOX[key] });
  }
  if (amountOf(vr, 'r3b') !== 0) steps.push({ kind: 'euSales', box: 'r3b' });
  steps.push({ kind: 'file', box: 'r5g' });
  return steps;
}

/** A step's name, to stay on it while the figures are counted again. */
export function stepKey(step: VatStep): string {
  return step.kind === 'check' ? step.key : step.kind;
}

export interface VatRow {
  key: string;
  turnover: number | null;
  vat: number | null;
  total: boolean;
}

/** A return copied by hand (`features.vatReport`): its filled boxes, then the three totals. */
export function countryVatRows(vr: Pick<VatReturn, 'rubrieken'>, country: VatReportCountry): VatRow[] {
  const rows = vatReportForm(country)
    .groups.filter((group) => group.key !== 'balance')
    .flatMap((group) =>
      group.boxes.map((key) => {
        const amount = boxAmount(vr.rubrieken, key);
        return {
          key,
          turnover: group.amounts === 'base' ? amount : null,
          vat: group.amounts === 'tax' ? amount : null,
          total: false,
        };
      }),
    )
    .filter((row) => row.turnover || row.vat);
  const totals = ['r5a', 'r5b', 'r5g'].map((key) => ({ key, turnover: null, vat: amountOf(vr, key), total: key === 'r5g' }));
  return [...rows, ...totals];
}

/** The boxes with something in them, and the lines of the sum: what is due, what comes back, and what is left. */
export function vatRows(vr: Pick<VatReturn, 'rubrieken'>): VatRow[] {
  const boxes = VAT_BOXES.map(({ key, turnover, vat }) => ({
    key,
    turnover: amountOf(vr, turnover),
    vat: vat ? amountOf(vr, vat) : null,
    total: false,
  })).filter((row) => row.turnover !== 0 || Boolean(row.vat));
  const totals = ['r5a', 'r5b', 'r5d', 'r5e', 'r5f', 'r5g']
    .filter((key) => ['r5a', 'r5b', 'r5g'].includes(key) || amountOf(vr, key) !== 0)
    .map((key) => ({ key, turnover: null, vat: amountOf(vr, key), total: key === 'r5g' }));
  return [...boxes, ...totals];
}

/** The last return of the same length before this one, to compare with. */
export function previousReturn(vr: VatReturn, all: readonly VatReturn[]): VatReturn | null {
  const before = all.filter(
    (other) => other.id !== vr.id && !other.correctionOfId && other.periodType === vr.periodType && other.periodStart < vr.periodStart,
  );
  return before.reduce<VatReturn | null>((last, other) => (last && last.periodStart > other.periodStart ? last : other), null);
}

/** The return to be led through: the oldest one that can be filed. */
export function returnToFile(all: readonly VatReturn[]): VatReturn | null {
  return all
    .filter((vr) => canFileVatReturn(vr.status))
    .reduce<VatReturn | null>((first, vr) => (first && first.periodStart <= vr.periodStart ? first : vr), null);
}
