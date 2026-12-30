import { invoiceLabels, type OwnWords } from '../labels';
import type { InvoiceRequirements } from '../types';

/** What a French invoice says differently. */
const ownWords: OwnWords = {
  creditNote: { fr: 'Avoir' },
  invoiceNumber: { fr: 'Facture n°' },
  date: { fr: 'Date d’émission' },
  dueDate: { fr: 'Date d’échéance' },
  from: { fr: 'Vendeur' },
  billTo: { fr: 'Client' },
  description: { fr: 'Désignation' },
  unitPrice: { fr: 'Prix unitaire HT' },
  amount: { fr: 'Montant HT' },
  subtotal: { fr: 'Total HT' },
  total: { fr: 'Total TTC' },
  amountPaid: { fr: 'Déjà réglé' },
  balanceDue: { fr: 'Reste à payer' },
  paymentInstructions: { fr: 'Modalités de paiement' },
  vatNumberLabel: { fr: 'N° TVA' },
  registrationLabel: { fr: 'SIREN/SIRET', en: 'SIREN/SIRET' },
  draftNotice: { fr: 'Brouillon : facture non valable' },
};

/**
 * The statements an invoice without VAT needs (article 242 nonies A of
 * annex II to the CGI), in the language of the invoice: "Autoliquidation"
 * when the customer owes the VAT, otherwise the article that exempts it.
 */
export const frNotices = {
  reverseChargeDomestic: {
    fr: 'Autoliquidation (art. 283 du CGI)',
    en: 'Reverse charge (Autoliquidation, article 283 of the CGI)',
  },
  reverseChargeEu: {
    fr: 'Autoliquidation (art. 259-1 du CGI et art. 196 de la directive 2006/112/CE)',
    en: 'Reverse charge (Article 196 of Directive 2006/112/EC)',
  },
  euGoods: {
    fr: 'Exonération de TVA, art. 262 ter, I du CGI',
    en: 'Exempt from VAT: intra-Community supply (article 262 ter, I of the CGI)',
  },
  export: {
    fr: 'Exonération de TVA, art. 262, I du CGI',
    en: 'Exempt from VAT: export (article 262, I of the CGI)',
  },
  exempt: {
    fr: 'Exonération de TVA, art. 261 du CGI',
    en: 'Exempt from VAT (article 261 of the CGI)',
  },
  outsideScope: {
    fr: 'TVA non applicable, art. 259-1 du CGI',
    en: 'Not subject to French VAT (article 259-1 of the CGI)',
  },
} as const;

/**
 * Every invoice to a business states the discount for early payment, the
 * interest on late payment and the fixed sum of 40 euros (article L441-9 of
 * the commercial code). The interest is the one the law sets for a seller
 * who agreed nothing else (article L441-10).
 */
const PAYMENT_TERMS = {
  fr: 'Pas d’escompte pour paiement anticipé. En cas de retard de paiement par un professionnel : pénalités au taux de refinancement de la BCE majoré de 10 points et indemnité forfaitaire de 40 € pour frais de recouvrement.',
  en: 'No discount for early payment. Businesses that pay late owe interest at the ECB refinancing rate plus 10 percentage points and a fixed sum of €40 for recovery costs.',
};

export function getFrInvoiceRequirements(locale = 'fr-FR'): InvoiceRequirements {
  const language = locale.slice(0, 2).toLowerCase() === 'fr' ? 'fr' : 'en';
  return {
    formatInvoiceNumber: (prefix, value, padding) => `${prefix}${String(value).padStart(padding, '0')}`,
    defaultPadding: 4,
    requiredFields: ['vatNumber', 'registrationNumber', 'address'],
    recommendedFields: ['iban'],
    requiredFooter: PAYMENT_TERMS[language],
    labels: invoiceLabels(['fr', 'en'], ownWords, locale),
  };
}
