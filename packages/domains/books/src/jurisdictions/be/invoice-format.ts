import type { InvoiceLabels, InvoiceRequirements } from '../types';

const nlLabels: InvoiceLabels = {
  invoice: 'Factuur',
  creditNote: 'Creditnota',
  invoiceNumber: 'Factuurnummer',
  date: 'Factuurdatum',
  dueDate: 'Vervaldatum',
  from: 'Van',
  billTo: 'Factureren aan',
  shipTo: 'Leveringsadres',
  description: 'Omschrijving',
  quantity: 'Aantal',
  unitPrice: 'Eenheidsprijs',
  tax: 'Btw',
  amount: 'Bedrag',
  subtotal: 'Totaal exclusief btw',
  discount: 'Korting',
  taxTotal: 'Totaal btw',
  total: 'Te betalen',
  amountPaid: 'Betaald',
  balanceDue: 'Openstaand',
  paymentInstructions: 'Betalingsgegevens',
  vatNumberLabel: 'Btw-nummer',
  registrationLabel: 'Ondernemingsnummer',
  draftNotice: 'Ontwerp: geen geldige factuur',
  reference: 'Referentie',
  notes: 'Opmerkingen',
  terms: 'Voorwaarden',
};

const frLabels: InvoiceLabels = {
  invoice: 'Facture',
  creditNote: 'Note de crédit',
  invoiceNumber: 'Numéro de facture',
  date: 'Date de facture',
  dueDate: 'Échéance',
  from: 'De',
  billTo: 'Facturer à',
  shipTo: 'Adresse de livraison',
  description: 'Description',
  quantity: 'Quantité',
  unitPrice: 'Prix unitaire',
  tax: 'TVA',
  amount: 'Montant',
  subtotal: 'Total hors TVA',
  discount: 'Remise',
  taxTotal: 'Total TVA',
  total: 'À payer',
  amountPaid: 'Payé',
  balanceDue: 'Solde dû',
  paymentInstructions: 'Informations de paiement',
  vatNumberLabel: 'Numéro de TVA',
  registrationLabel: 'Numéro d’entreprise',
  draftNotice: 'Brouillon : pas une facture valable',
  reference: 'Référence',
  notes: 'Remarques',
  terms: 'Conditions',
};

const enLabels: InvoiceLabels = {
  invoice: 'Invoice',
  creditNote: 'Credit note',
  invoiceNumber: 'Invoice number',
  date: 'Invoice date',
  dueDate: 'Due date',
  from: 'From',
  billTo: 'Bill to',
  shipTo: 'Ship to',
  description: 'Description',
  quantity: 'Quantity',
  unitPrice: 'Unit price',
  tax: 'VAT',
  amount: 'Amount',
  subtotal: 'Total excluding VAT',
  discount: 'Discount',
  taxTotal: 'VAT total',
  total: 'Total',
  amountPaid: 'Paid',
  balanceDue: 'Balance due',
  paymentInstructions: 'Payment instructions',
  vatNumberLabel: 'VAT number',
  registrationLabel: 'Enterprise number',
  draftNotice: 'Draft: not a valid invoice',
};

/**
 * The statements Belgian law wants on an invoice without VAT, in the
 * language of the invoice. The long text of the domestic reverse charge is
 * article 20 § 3 of royal decree no. 1 (since 2023): without it the seller
 * stays liable when the customer turns out not to file returns.
 */
export const beNotices = {
  reverseChargeDomestic: {
    nl: 'Verlegging van heffing. Bij gebrek aan schriftelijke betwisting binnen een termijn van één maand na de ontvangst van de factuur, wordt de afnemer geacht te erkennen dat hij een belastingplichtige is gehouden tot de indiening van periodieke aangiften. Als die voorwaarde niet vervuld is, is de afnemer ten aanzien van die voorwaarde aansprakelijk voor de betaling van de verschuldigde belasting, interesten en geldboeten.',
    fr: "Autoliquidation. En l'absence de contestation par écrit, dans un délai d'un mois à compter de la réception de la facture, le client est présumé reconnaître qu'il est un assujetti tenu au dépôt de déclarations périodiques. Si cette condition n'est pas remplie, le client endossera, par rapport à cette condition, la responsabilité quant au paiement de la taxe, des intérêts et des amendes dus.",
    en: 'Reverse charge. Unless the customer disputes it in writing within one month of receiving the invoice, the customer is deemed to acknowledge that it is a taxable person required to file periodic returns. If that condition is not met, the customer is liable for the tax, interest and fines due.',
  },
  reverseChargeEu: {
    nl: 'Btw verlegd (artikel 196 Richtlijn 2006/112/EG)',
    fr: 'Autoliquidation (article 196 de la directive 2006/112/CE)',
    en: 'Reverse charge (Article 196 of Directive 2006/112/EC)',
  },
  euGoods: {
    nl: 'Vrijgesteld van btw: intracommunautaire levering (artikel 39bis WBTW)',
    fr: 'Exempté de TVA : livraison intracommunautaire (article 39bis du Code de la TVA)',
    en: 'Exempt from VAT: intra-Community supply (Article 39bis of the Belgian VAT Code)',
  },
  export: {
    nl: 'Vrijgesteld van btw: uitvoer (artikel 39 WBTW)',
    fr: 'Exempté de TVA : exportation (article 39 du Code de la TVA)',
    en: 'Exempt from VAT: export (Article 39 of the Belgian VAT Code)',
  },
  exempt: {
    nl: 'Vrijgesteld van btw (artikel 44 WBTW)',
    fr: 'Exempté de TVA (article 44 du Code de la TVA)',
    en: 'Exempt from VAT (Article 44 of the Belgian VAT Code)',
  },
} as const;

export function getBeInvoiceRequirements(locale = 'nl-BE'): InvoiceRequirements {
  const byLanguage: Record<string, InvoiceLabels> = { nl: nlLabels, fr: frLabels };
  return {
    formatInvoiceNumber: (prefix, value, padding) => `${prefix}${String(value).padStart(padding, '0')}`,
    defaultPadding: 4,
    // The enterprise number is the VAT number without "BE", so it is recommended, not required twice.
    requiredFields: ['vatNumber', 'iban', 'address'],
    recommendedFields: ['registrationNumber'],
    labels: byLanguage[locale.slice(0, 2).toLowerCase()] ?? enLabels,
  };
}
