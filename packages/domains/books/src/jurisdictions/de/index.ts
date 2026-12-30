import type { JurisdictionAdapter, TaxIdentifierValidation } from '../types';
import { NO_FEATURES } from '../features';
import { noTaxReturnFile, resolveSupplyTaxRate } from '../eu';
import { deChartOfAccounts } from './chart-of-accounts';
import { deTaxCategories } from './tax-categories';
import { getDeInvoiceRequirements } from './invoice-format';

export { deNotices } from './invoice-format';

/** The ninth digit of a VAT ID checks the eight before it (ISO 7064, MOD 11,10). */
function checkDigit(digits: string): number {
  let product = 10;
  for (const digit of digits) {
    const sum = (Number(digit) + product) % 10 || 10;
    product = (sum * 2) % 11;
  }
  return (11 - product) % 10;
}

function validateVatId(value: string): TaxIdentifierValidation {
  const digits = value.replace(/[\s.-]/g, '').replace(/^DE/i, '');
  if (!/^[1-9]\d{8}$/.test(digits) || checkDigit(digits.slice(0, 8)) !== Number(digits[8])) {
    return { valid: false, error: 'German VAT ID must be DE and 9 digits, like DE136695976' };
  }
  return { valid: true, formatted: `DE${digits}` };
}

/** The Steuernummer: 10 or 11 digits as the tax office writes it (per state), 13 in the ELSTER form. */
function validateTaxNumber(value: string): TaxIdentifierValidation {
  const text = value.trim();
  const digits = text.replace(/[\s/]/g, '');
  if (!/^(\d{10,11}|\d{13})$/.test(digits)) {
    return { valid: false, error: 'German tax number must be 10, 11 or 13 digits, like 21/815/08150' };
  }
  return { valid: true, formatted: text };
}

export const deAdapter: JurisdictionAdapter = {
  code: 'DE',
  name: 'Germany',
  defaultLocale: 'de-DE',
  defaultCurrency: 'EUR',
  features: { ...NO_FEATURES, vatReport: true },
  terminology: {
    tax: 'vat',
    taxId: 'vat_number',
    registrationId: 'steuernummer',
    supplier: 'supplier',
    creditNote: 'credit_note',
  },
  purchaseTax: 'recoverable',
  // § 17 (2) no. 1 UStG: the VAT of a claim that cannot be collected comes back.
  badDebtVatRelief: true,

  getChartOfAccountsTemplate: () => deChartOfAccounts,
  getStandardTaxCategories: () => deTaxCategories,

  validateTaxIdentifier(type, value) {
    if (type === 'vatNumber') return validateVatId(value);
    if (type === 'registrationNumber') return validateTaxNumber(value);
    return { valid: true, formatted: value };
  },

  buildTaxReturn: noTaxReturnFile('Germany'),

  getInvoiceRequirements: (locale) => getDeInvoiceRequirements(locale ?? 'de-DE'),

  // § 3a (2) and (4) UStG for services to customers outside the EU.
  resolveTaxRate: (ctx) => resolveSupplyTaxRate('DE', '19.00', ctx),
};
