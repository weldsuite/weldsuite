import type { JurisdictionAdapter, TaxIdentifierValidation } from '../types';
import { NO_FEATURES } from '../features';
import { noTaxReturnFile, resolveEuTaxRate } from '../eu';
import { beChartOfAccounts } from './chart-of-accounts';
import { beTaxCategories } from './tax-categories';
import { getBeInvoiceRequirements } from './invoice-format';

export { beNotices } from './invoice-format';

/** The language of the books: French for a French-language entity, otherwise Dutch. */
const languageOf = (locale?: string | null) => (locale?.toLowerCase().startsWith('fr') ? 'fr' : 'nl');

/**
 * The enterprise number (KBO / BCE): ten digits starting with 0 or 1, of which the last two are
 * 97 minus the remainder of the first eight divided by 97.
 */
function enterpriseNumber(value: string): string | null {
  const digits = value.replace(/[\s.-]/g, '');
  if (!/^[01]\d{9}$/.test(digits)) return null;
  return 97 - (Number(digits.slice(0, 8)) % 97) === Number(digits.slice(8)) ? digits : null;
}

function validateVatNumber(value: string): TaxIdentifierValidation {
  const number = enterpriseNumber(value.replace(/^\s*BE/i, ''));
  if (!number) return { valid: false, error: 'Belgian VAT number must be BE and 10 digits, like BE0123456749' };
  return { valid: true, formatted: `BE${number}` };
}

function validateEnterpriseNumber(value: string): TaxIdentifierValidation {
  const number = enterpriseNumber(value.replace(/^\s*BE/i, ''));
  if (!number) return { valid: false, error: 'Belgian enterprise number must be 10 digits, like 0123.456.749' };
  return { valid: true, formatted: number };
}

export const beAdapter: JurisdictionAdapter = {
  code: 'BE',
  name: 'Belgium',
  defaultLocale: 'nl-BE',
  defaultCurrency: 'EUR',
  features: { ...NO_FEATURES, vatReport: true },
  terminology: {
    tax: 'vat',
    taxId: 'vat_number',
    registrationId: 'kbo',
    supplier: 'supplier',
    creditNote: 'credit_note',
  },
  purchaseTax: 'recoverable',
  // Article 77 § 1, 7° of the VAT Code: the VAT of a lost claim comes back through box 62.
  badDebtVatRelief: true,

  getChartOfAccountsTemplate: (opts) => beChartOfAccounts(languageOf(opts?.locale)),
  getStandardTaxCategories: (opts) => beTaxCategories(languageOf(opts?.locale)),

  validateTaxIdentifier(type, value) {
    if (type === 'vatNumber') return validateVatNumber(value);
    if (type === 'registrationNumber') return validateEnterpriseNumber(value);
    return { valid: true, formatted: value };
  },

  buildTaxReturn: noTaxReturnFile('Belgium'),

  getInvoiceRequirements: (locale) => getBeInvoiceRequirements(locale ?? 'nl-BE'),

  resolveTaxRate: (ctx) => resolveEuTaxRate('BE', '21.00', ctx),
};
