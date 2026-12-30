import { invoiceLabels, type LabelTable } from '../labels';
import type { InvoiceRequirements } from '../types';

/** The words on the invoice, in German and English. */
const labels: LabelTable = {
  languages: ['de', 'en'],
  texts: {
    invoice: ['Rechnung', 'Invoice'],
    // In German VAT law a "Gutschrift" is an invoice the customer writes (§ 14 (2) UStG).
    creditNote: ['Rechnungskorrektur', 'Credit note'],
    invoiceNumber: ['Rechnungsnummer', 'Invoice number'],
    date: ['Rechnungsdatum', 'Invoice date'],
    dueDate: ['Fällig am', 'Due date'],
    from: ['Von', 'From'],
    billTo: ['Rechnung an', 'Bill to'],
    shipTo: ['Lieferadresse', 'Ship to'],
    description: ['Beschreibung', 'Description'],
    quantity: ['Menge', 'Quantity'],
    unitPrice: ['Einzelpreis', 'Unit price'],
    tax: ['USt', 'VAT'],
    amount: ['Betrag', 'Amount'],
    subtotal: ['Nettobetrag', 'Total excluding VAT'],
    discount: ['Rabatt', 'Discount'],
    taxTotal: ['Umsatzsteuer gesamt', 'VAT total'],
    total: ['Gesamtbetrag', 'Total'],
    amountPaid: ['Bezahlt', 'Paid'],
    balanceDue: ['Offener Betrag', 'Balance due'],
    paymentInstructions: ['Zahlungsinformationen', 'Payment instructions'],
    vatNumberLabel: ['USt-IdNr.', 'VAT ID'],
    registrationLabel: ['Steuernummer', 'Tax number'],
    draftNotice: ['Entwurf: keine gültige Rechnung', 'Draft: not a valid invoice'],
    reference: ['Referenz', 'Reference'],
    notes: ['Anmerkungen', 'Notes'],
    terms: ['Zahlungsbedingungen', 'Terms'],
  },
};

/**
 * The statements an invoice without VAT needs (§ 14 (4) no. 8 and § 14a
 * UStG), in the language of the invoice. "Steuerschuldnerschaft des
 * Leistungsempfängers" is the wording of the law itself (§ 14a (5)).
 */
export const deNotices = {
  reverseChargeDomestic: {
    de: 'Steuerschuldnerschaft des Leistungsempfängers',
    en: 'Reverse charge (Steuerschuldnerschaft des Leistungsempfängers)',
  },
  reverseChargeEu: {
    de: 'Steuerschuldnerschaft des Leistungsempfängers',
    en: 'Reverse charge (Article 196 of Directive 2006/112/EC)',
  },
  euGoods: {
    de: 'Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1b UStG)',
    en: 'Exempt from VAT: intra-Community supply (§ 4 no. 1b UStG)',
  },
  export: {
    de: 'Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1a UStG)',
    en: 'Exempt from VAT: export (§ 4 no. 1a UStG)',
  },
  exempt: {
    de: 'Umsatzsteuerfrei (§ 4 UStG)',
    en: 'Exempt from VAT (§ 4 UStG)',
  },
  outsideScope: {
    de: 'In Deutschland nicht steuerbare Leistung',
    en: 'Not subject to German VAT',
  },
} as const;

/**
 * Every invoice states the date of the supply, also when it is the invoice
 * date (§ 14 (4) no. 6 UStG); a line with another date says so itself.
 */
const SUPPLY_DATE = {
  de: 'Das Leistungsdatum entspricht dem Rechnungsdatum, sofern nicht anders angegeben.',
  en: 'The date of supply is the invoice date unless stated otherwise.',
};

export function getDeInvoiceRequirements(locale = 'de-DE'): InvoiceRequirements {
  const language = locale.slice(0, 2).toLowerCase() === 'de' ? 'de' : 'en';
  return {
    formatInvoiceNumber: (prefix, value, padding) => `${prefix}${String(value).padStart(padding, '0')}`,
    defaultPadding: 4,
    requiredFields: ['vatNumber', 'address'],
    recommendedFields: ['registrationNumber', 'iban'],
    // § 14 (4) no. 2 UStG: the tax number or the VAT ID.
    registrationNumberSuffices: true,
    requiredFooter: SUPPLY_DATE[language],
    labels: invoiceLabels(labels, locale),
  };
}
