import { invoiceLabels, type OwnWords } from '../labels';
import type { InvoiceRequirements } from '../types';

/** What a German invoice says differently. */
const ownWords: OwnWords = {
  vatNumberLabel: { en: 'VAT ID' },
  registrationLabel: { de: 'Steuernummer', en: 'Tax number' },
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
    labels: invoiceLabels(['de', 'en'], ownWords, locale),
  };
}
