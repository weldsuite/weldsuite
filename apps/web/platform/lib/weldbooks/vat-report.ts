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
  /** The amounts the form takes in whole euros: none, those without VAT, or all. */
  wholeEuros: 'none' | 'base' | 'all';
  /** Amounts only the user knows (`manual` in the labels), such as a correction of an earlier return. */
  manual: readonly string[];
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
    wholeEuros: 'none',
    manual: ['m61', 'm62'],
  },
  DE: {
    decimal: ',',
    periods: ['monthly', 'quarterly'],
    groups: [
      { key: 'sales', amounts: 'base', boxes: ['b81', 'b86', 'b87', 'b35'] },
      { key: 'salesVat', amounts: 'tax', boxes: ['b36'] },
      { key: 'exempt', amounts: 'base', boxes: ['b41', 'b43', 'b48'] },
      { key: 'acquisitions', amounts: 'base', boxes: ['b91', 'b89', 'b93', 'b95'] },
      { key: 'acquisitionsVat', amounts: 'tax', boxes: ['b98'] },
      { key: 'reversed', amounts: 'base', boxes: ['b46', 'b84'] },
      { key: 'reversedVat', amounts: 'tax', boxes: ['b47', 'b85'] },
      { key: 'other', amounts: 'base', boxes: ['b60', 'b21', 'b45'] },
      { key: 'deductible', amounts: 'tax', boxes: ['b66', 'b61', 'b62', 'b67', 'b39'] },
      { key: 'balance', amounts: 'tax', boxes: ['b83'] },
      { key: 'notes', amounts: 'base', boxes: ['b50'] },
    ],
    wholeEuros: 'base',
    manual: ['m62', 'm39'],
  },
  FR: {
    decimal: ',',
    periods: ['monthly', 'quarterly'],
    groups: [
      { key: 'taxable', amounts: 'base', boxes: ['bA1', 'bA2', 'bA3', 'bA4', 'bB2', 'bB5'] },
      { key: 'untaxed', amounts: 'base', boxes: ['bE1', 'bE2', 'bE3', 'bF2', 'bF8'] },
      {
        key: 'rates',
        amounts: 'base',
        boxes: ['b08', 't08', 'b09', 't09', 'b9B', 't9B', 'bT6', 'tT6', 'b13', 't13'],
      },
      { key: 'imports', amounts: 'base', boxes: ['bI1', 'tI1', 'bI2', 'tI2', 'bI4', 'tI4', 'bI5', 'tI5'] },
      { key: 'due', amounts: 'tax', boxes: ['b15', 'b16', 'b17'] },
      { key: 'deductible', amounts: 'tax', boxes: ['b19', 'b20', 'b21', 'b22', 'b23', 'b24'] },
      { key: 'balance', amounts: 'tax', boxes: ['b25', 'b28'] },
    ],
    wholeEuros: 'all',
    manual: ['m22'],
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

/** The number printed on the form: `b03` is box 03. A line of the French form has two, `b08` without VAT and `t08` its VAT. */
export function boxNumber(box: string): string {
  return box.slice(1);
}

/** An amount as the tax office's form takes it: no thousands separator, no currency, and cents where it wants them. */
export function amountToCopy(
  amount: number,
  form: Pick<VatReportForm, 'decimal' | 'wholeEuros'>,
  amounts: VatReportGroup['amounts'] = 'tax',
): string {
  const decimals = form.wholeEuros === 'all' || form.wholeEuros === amounts ? 0 : 2;
  return amount.toFixed(decimals).replace('.', form.decimal);
}

/** The filled boxes as tab-separated text, a box per line. */
export function boxesToCopy(amounts: Amounts, form: VatReportForm): string {
  return form.groups
    .flatMap((group) => group.boxes.map((box) => ({ box, amount: boxAmount(amounts, box), kind: group.amounts })))
    .filter(({ amount }) => amount !== 0)
    .map(({ box, amount, kind }) => `${boxNumber(box)}\t${amountToCopy(amount, form, kind)}`)
    .join('\n');
}

/** An amount typed with a comma or a point, null when it is none or below 0. An empty field is 0. */
export function readAmount(typed: string): number | null {
  const text = typed.trim().replace(',', '.');
  if (text === '') return 0;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}
