import type { InvoiceLabels } from './types';

type InvoiceLabel = keyof Required<Omit<InvoiceLabels,
  | 'hsnSac' | 'placeOfSupply' | 'taxableValue'
  | 'ncm' | 'cfop' | 'includedTaxes' | 'withholdings' | 'netAmount' | 'informationalTaxes' | 'fiscalDocument' | 'accessKey' | 'pixPayment'
>>;

const LANGUAGES = ['nl', 'fr', 'de', 'en'] as const;

type Language = (typeof LANGUAGES)[number];

/** The words on an invoice in the EU, in the order of `LANGUAGES`. A country gives the ones it says differently. */
const WORDS: Record<Exclude<InvoiceLabel, 'registrationLabel'>, readonly [string, string, string, string]> = {
  invoice: ['Factuur', 'Facture', 'Rechnung', 'Invoice'],
  // In German VAT law a "Gutschrift" is an invoice the customer writes (§ 14 (2) UStG).
  creditNote: ['Creditnota', 'Note de crédit', 'Rechnungskorrektur', 'Credit note'],
  invoiceNumber: ['Factuurnummer', 'Numéro de facture', 'Rechnungsnummer', 'Invoice number'],
  date: ['Factuurdatum', 'Date de facture', 'Rechnungsdatum', 'Invoice date'],
  dueDate: ['Vervaldatum', 'Échéance', 'Fällig am', 'Due date'],
  from: ['Van', 'De', 'Von', 'From'],
  billTo: ['Factureren aan', 'Facturer à', 'Rechnung an', 'Bill to'],
  shipTo: ['Leveringsadres', 'Adresse de livraison', 'Lieferadresse', 'Ship to'],
  description: ['Omschrijving', 'Description', 'Beschreibung', 'Description'],
  quantity: ['Aantal', 'Quantité', 'Menge', 'Quantity'],
  unitPrice: ['Eenheidsprijs', 'Prix unitaire', 'Einzelpreis', 'Unit price'],
  tax: ['Btw', 'TVA', 'USt', 'VAT'],
  amount: ['Bedrag', 'Montant', 'Betrag', 'Amount'],
  subtotal: ['Totaal exclusief btw', 'Total hors TVA', 'Nettobetrag', 'Total excluding VAT'],
  discount: ['Korting', 'Remise', 'Rabatt', 'Discount'],
  taxTotal: ['Totaal btw', 'Total TVA', 'Umsatzsteuer gesamt', 'VAT total'],
  total: ['Te betalen', 'À payer', 'Gesamtbetrag', 'Total'],
  amountPaid: ['Betaald', 'Payé', 'Bezahlt', 'Paid'],
  balanceDue: ['Openstaand', 'Solde dû', 'Offener Betrag', 'Balance due'],
  paymentInstructions: ['Betalingsgegevens', 'Informations de paiement', 'Zahlungsinformationen', 'Payment instructions'],
  vatNumberLabel: ['Btw-nummer', 'Numéro de TVA', 'USt-IdNr.', 'VAT number'],
  draftNotice: ['Ontwerp: geen geldige factuur', 'Brouillon : pas une facture valable', 'Entwurf: keine gültige Rechnung', 'Draft: not a valid invoice'],
  reference: ['Referentie', 'Référence', 'Referenz', 'Reference'],
  notes: ['Opmerkingen', 'Remarques', 'Anmerkungen', 'Notes'],
  terms: ['Voorwaarden', 'Conditions', 'Zahlungsbedingungen', 'Terms'],
};

/** The words of a country that differ from `WORDS`, by language, and what it calls its registration number. */
export type OwnWords = Partial<Record<InvoiceLabel, Partial<Record<Language, string>>>> & {
  registrationLabel: Partial<Record<Language, string>>;
};

/** The labels in the language of `locale`, or in English when the country has no invoices in it. */
export function invoiceLabels(languages: readonly Language[], own: OwnWords, locale: string): InvoiceLabels {
  const language = languages.find((code) => code === locale.slice(0, 2).toLowerCase()) ?? 'en';
  const shared = Object.entries(WORDS).map(([label, words]) => [label, words[LANGUAGES.indexOf(language)]]);
  const different = Object.entries(own).flatMap(([label, words]) => (words[language] ? [[label, words[language]]] : []));
  return Object.fromEntries([...shared, ...different]) as InvoiceLabels;
}
