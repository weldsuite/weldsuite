import { invoiceLabels, type LabelTable } from '../labels';
import type { InvoiceRequirements } from '../types';

/** The words on the invoice, in Dutch, French and English. */
const labels: LabelTable = {
  languages: ['nl', 'fr', 'en'],
  texts: {
    invoice: ['Factuur', 'Facture', 'Invoice'],
    creditNote: ['Creditnota', 'Note de crédit', 'Credit note'],
    invoiceNumber: ['Factuurnummer', 'Numéro de facture', 'Invoice number'],
    date: ['Factuurdatum', 'Date de facture', 'Invoice date'],
    dueDate: ['Vervaldatum', 'Échéance', 'Due date'],
    from: ['Van', 'De', 'From'],
    billTo: ['Factureren aan', 'Facturer à', 'Bill to'],
    shipTo: ['Leveringsadres', 'Adresse de livraison', 'Ship to'],
    description: ['Omschrijving', 'Description', 'Description'],
    quantity: ['Aantal', 'Quantité', 'Quantity'],
    unitPrice: ['Eenheidsprijs', 'Prix unitaire', 'Unit price'],
    tax: ['Btw', 'TVA', 'VAT'],
    amount: ['Bedrag', 'Montant', 'Amount'],
    subtotal: ['Totaal exclusief btw', 'Total hors TVA', 'Total excluding VAT'],
    discount: ['Korting', 'Remise', 'Discount'],
    taxTotal: ['Totaal btw', 'Total TVA', 'VAT total'],
    total: ['Te betalen', 'À payer', 'Total'],
    amountPaid: ['Betaald', 'Payé', 'Paid'],
    balanceDue: ['Openstaand', 'Solde dû', 'Balance due'],
    paymentInstructions: ['Betalingsgegevens', 'Informations de paiement', 'Payment instructions'],
    vatNumberLabel: ['Btw-nummer', 'Numéro de TVA', 'VAT number'],
    registrationLabel: ['Ondernemingsnummer', 'Numéro d’entreprise', 'Enterprise number'],
    draftNotice: ['Ontwerp: geen geldige factuur', 'Brouillon : pas une facture valable', 'Draft: not a valid invoice'],
    reference: ['Referentie', 'Référence', 'Reference'],
    notes: ['Opmerkingen', 'Remarques', 'Notes'],
    terms: ['Voorwaarden', 'Conditions', 'Terms'],
  },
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
  return {
    formatInvoiceNumber: (prefix, value, padding) => `${prefix}${String(value).padStart(padding, '0')}`,
    defaultPadding: 4,
    // The enterprise number is the VAT number without "BE", so it is recommended, not required twice.
    requiredFields: ['vatNumber', 'iban', 'address'],
    recommendedFields: ['registrationNumber'],
    labels: invoiceLabels(labels, locale),
  };
}
