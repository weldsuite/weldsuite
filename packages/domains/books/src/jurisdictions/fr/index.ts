import type { JurisdictionAdapter, TaxIdentifierValidation } from '../types';
import { NO_FEATURES } from '../features';
import { noTaxReturnFile, resolveSupplyTaxRate } from '../eu';
import { frChartOfAccounts } from './chart-of-accounts';
import { frTaxCategories } from './tax-categories';
import { getFrInvoiceRequirements } from './invoice-format';

export { frNotices } from './invoice-format';

/** The Luhn check of a SIREN or SIRET. */
function passesLuhn(digits: string): boolean {
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

const isSiren = (digits: string) => /^\d{9}$/.test(digits) && passesLuhn(digits);

/** `FR`, a key of two characters and the SIREN. A key of two digits follows from the SIREN. */
function validateVatNumber(value: string): TaxIdentifierValidation {
  const compact = value.replace(/[\s.-]/g, '').toUpperCase().replace(/^FR/, '');
  const [key, siren] = [compact.slice(0, 2), compact.slice(2)];
  const expected = String((12 + 3 * (Number(siren) % 97)) % 97).padStart(2, '0');
  if (!/^[0-9A-HJ-NP-Z]{2}$/.test(key) || !isSiren(siren) || (/^\d\d$/.test(key) && key !== expected)) {
    return { valid: false, error: 'French VAT number must be FR, 2 characters and the SIREN, like FR44732829320' };
  }
  return { valid: true, formatted: `FR${compact}` };
}

/** The SIREN of the company, or the SIRET of its seat, which starts with it. */
function validateSiren(value: string): TaxIdentifierValidation {
  const digits = value.replace(/[\s.-]/g, '');
  const siret = /^\d{14}$/.test(digits) && isSiren(digits.slice(0, 9)) && passesLuhn(digits);
  if (!siret && !isSiren(digits)) {
    return { valid: false, error: 'SIREN must be 9 digits, like 732829320, or a SIRET of 14 digits' };
  }
  return { valid: true, formatted: digits };
}

export const frAdapter: JurisdictionAdapter = {
  code: 'FR',
  name: 'France',
  defaultLocale: 'fr-FR',
  defaultCurrency: 'EUR',
  features: { ...NO_FEATURES, vatReport: true },
  terminology: {
    tax: 'vat',
    taxId: 'vat_number',
    registrationId: 'siren',
    supplier: 'supplier',
    creditNote: 'credit_note',
  },
  purchaseTax: 'recoverable',
  // Article 272, 1 of the CGI: the VAT of a claim that is lost for good comes back.
  badDebtVatRelief: true,

  getChartOfAccountsTemplate: () => frChartOfAccounts,
  getStandardTaxCategories: () => frTaxCategories,

  validateTaxIdentifier(type, value) {
    if (type === 'vatNumber') return validateVatNumber(value);
    if (type === 'registrationNumber') return validateSiren(value);
    return { valid: true, formatted: value };
  },

  buildTaxReturn: noTaxReturnFile('France'),

  getInvoiceRequirements: (locale) => getFrInvoiceRequirements(locale ?? 'fr-FR'),

  // Article 259 of the CGI for services to customers outside the EU.
  resolveTaxRate: (ctx) => resolveSupplyTaxRate('FR', '20.00', ctx),
};
