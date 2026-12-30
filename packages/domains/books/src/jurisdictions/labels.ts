import type { InvoiceLabels } from './types';

type InvoiceLabel = keyof Required<Omit<InvoiceLabels,
  | 'hsnSac' | 'placeOfSupply' | 'taxableValue'
  | 'ncm' | 'cfop' | 'includedTaxes' | 'withholdings' | 'netAmount' | 'informationalTaxes' | 'fiscalDocument' | 'accessKey' | 'pixPayment'
>>;

/** The labels of an invoice in several languages: the texts of each label, in the order of the languages. */
export interface LabelTable {
  languages: readonly string[];
  texts: Record<InvoiceLabel, readonly string[]>;
}

/** The labels in the language of `locale`, or in the last language of the table when it is not in it. */
export function invoiceLabels({ languages, texts }: LabelTable, locale: string): InvoiceLabels {
  const found = languages.indexOf(locale.slice(0, 2).toLowerCase());
  const of = (label: InvoiceLabel) => texts[label].at(found) ?? '';
  const labels = Object.keys(texts) as InvoiceLabel[];
  return Object.fromEntries(labels.map((label) => [label, of(label)])) as unknown as InvoiceLabels;
}
