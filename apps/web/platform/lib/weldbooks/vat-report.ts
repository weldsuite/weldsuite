/**
 * The VAT returns that customers copy by hand into the site of their tax
 * office (jurisdiction feature `vatReport`). The API works out the boxes
 * (`rust/modules/books-tax/src/country_returns`); this says how each form is
 * laid out. The labels are in `t.weldbooksVatReport.countries`.
 */

import type { TranslationsType } from '@weldsuite/i18n/types';

export interface VatReportGroup {
  /** Its title in `groups`. */
  key: string;
  /** The boxes hold amounts without VAT (`base`) or VAT itself (`tax`). */
  amounts: 'base' | 'tax';
  boxes: readonly string[];
}

export interface VatReportForm {
  /** The decimal sign the tax office's site takes. */
  decimal: ',' | '.';
  periods: readonly ('monthly' | 'quarterly' | 'yearly')[];
  groups: readonly VatReportGroup[];
  /** Amounts the user adds for returns filed before. */
  corrections: readonly string[];
}

const FORMS = {
  BE: {
    decimal: ',',
    periods: ['monthly', 'quarterly'],
    groups: [
      { key: 'sales', amounts: 'base', boxes: ['b00', 'b01', 'b02', 'b03', 'b44', 'b45', 'b46', 'b47', 'b48', 'b49'] },
      { key: 'purchases', amounts: 'base', boxes: ['b81', 'b82', 'b83', 'b84', 'b85', 'b86', 'b87', 'b88'] },
      { key: 'due', amounts: 'tax', boxes: ['b54', 'b55', 'b56', 'b57', 'b61', 'b63'] },
      { key: 'deductible', amounts: 'tax', boxes: ['b59', 'b62', 'b64'] },
      { key: 'balance', amounts: 'tax', boxes: ['b71', 'b72'] },
    ],
    corrections: ['m61', 'm62'],
  },
} as const satisfies Record<string, VatReportForm>;

export type VatReportCountry = keyof typeof FORMS;

/** The country as one whose return is copied by hand, or null. */
export function vatReportCountry(jurisdictionCode: string | null | undefined): VatReportCountry | null {
  const code = jurisdictionCode?.toUpperCase() ?? '';
  return code in FORMS ? (code as VatReportCountry) : null;
}

/** The country of the books when their return is copied by hand, or null. */
export function copiedReportCountry(features: { vatReport?: boolean }, code: string | null | undefined): VatReportCountry | null {
  return features.vatReport ? vatReportCountry(code) : null;
}

/** What the three totals of a return are called: the Dutch return has box numbers, a copied one does not. */
export function vatTotalLabels(country: VatReportCountry | null, t: TranslationsType) {
  const { due, deductible, balance } = t.weldbooksVatReport;
  if (country) return { due, deductible, balance };
  const { colR5a, colR5b, colR5g } = t.accounting.vat;
  return { due: colR5a, deductible: colR5b, balance: colR5g };
}

export function vatReportForm(country: VatReportCountry): VatReportForm {
  return FORMS[country];
}

type Amounts = Record<string, number> | null | undefined;

export function boxAmount(amounts: Amounts, box: string): number {
  return Number(amounts?.[box] ?? 0);
}

/** The number printed on the form: `b03` is box 03. */
export function boxNumber(box: string): string {
  return box.slice(1);
}

/** An amount as the tax office's form takes it: two decimals, no thousands separator, no currency. */
export function amountToCopy(amount: number, form: Pick<VatReportForm, 'decimal'>): string {
  return amount.toFixed(2).replace('.', form.decimal);
}

/** The filled boxes as tab-separated text, a box per line. */
export function boxesToCopy(amounts: Amounts, form: VatReportForm): string {
  return form.groups
    .flatMap((group) => group.boxes)
    .filter((box) => boxAmount(amounts, box) !== 0)
    .map((box) => `${boxNumber(box)}\t${amountToCopy(boxAmount(amounts, box), form)}`)
    .join('\n');
}

/** An amount typed with a comma or a point, null when it is none or below 0. An empty field is 0. */
export function readAmount(typed: string): number | null {
  const text = typed.trim().replace(',', '.');
  if (text === '') return 0;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}
