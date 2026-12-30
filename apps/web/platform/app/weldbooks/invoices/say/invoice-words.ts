/** What the assistant says about an invoice it made from a sentence. Pure functions. */
import type { InvoiceLineReason } from '@/lib/api/domains/weldbooks-assistant';
import type { InvoiceWithTax, TaxPreviewResult } from '@/lib/api/domains/weldbooks-sales-tax-preview';
import type { TranslationsType } from '@/lib/i18n/types';
import { fill } from '../../today/question-model';

export type SayCopy = TranslationsType['weldbooksAssistant']['say'];

interface Format {
  date: (date: string) => string;
  number: (value: string | number) => string;
}

/** "14 hours from Bakker kitchen, 4 January to 8 January." */
export function reasonText(reason: InvoiceLineReason, quantity: string | null, copy: SayCopy, format: Format): string {
  const values = {
    name: reason.name,
    hours: format.number(quantity ?? 0),
    from: reason.from ? format.date(reason.from) : '',
    to: reason.to ? format.date(reason.to) : '',
  };
  if (reason.kind === 'hours') return fill(reason.from === reason.to ? copy.why.hoursOneDay : copy.why.hours, values);
  return fill(copy.why[reason.kind], values);
}

/** The stored amounts of a draft, as the preview takes a calculation: what is shown is what was saved. */
export function storedCalculation(invoice: InvoiceWithTax): TaxPreviewResult {
  return {
    engine: null,
    engineRef: null,
    calculatedAt: '',
    warnings: [],
    shipToState: null,
    shipToPostalCode: null,
    addressIncomplete: false,
    subtotal: invoice.subtotal ?? '0',
    discountTotal: '0',
    taxTotal: invoice.taxTotal ?? '0',
    total: invoice.total ?? '0',
    lines: invoice.items.map((item, index) => ({
      index,
      lineTotal: item.lineTotal ?? '0',
      taxAmount: item.taxAmount ?? '0',
      taxRate: item.taxRate ?? '0',
    })) as TaxPreviewResult['lines'],
    jurisdictions: [],
    taxBreakdown: (invoice.taxBreakdown ?? []) as TaxPreviewResult['taxBreakdown'],
  };
}
