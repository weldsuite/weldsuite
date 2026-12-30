import { describe, expect, it } from 'vitest';
import { getAdapter, listJurisdictions } from '../registry';
import type { SystemAccountRole } from '../types';
import { beAdapter } from './index';

describe('Belgium', () => {
  it('is registered with a VAT report and none of the Dutch modules', () => {
    expect(getAdapter('be')).toBe(beAdapter);
    const features = listJurisdictions().find((j) => j.code === 'BE')?.features;
    expect(features).toMatchObject({ vatReport: true, vatReturn: false, icp: false, xafExport: false });
  });

  it('checks the enterprise number inside the VAT number', () => {
    const vat = (value: string) => beAdapter.validateTaxIdentifier('vatNumber', value);
    expect(vat('BE 0123.456.749')).toEqual({ valid: true, formatted: 'BE0123456749' });
    expect(vat('0123456749').formatted).toBe('BE0123456749');
    expect(vat('BE0123456789').valid).toBe(false);
    expect(vat('BE2123456749').valid).toBe(false);
    expect(beAdapter.validateTaxIdentifier('registrationNumber', '0123.456.749').formatted).toBe('0123456749');
  });

  it('names accounts and rates in the language of the entity', () => {
    const [nl, fr] = ['nl-BE', 'fr-BE'].map((locale) => beAdapter.getChartOfAccountsTemplate({ locale }));
    expect(nl.find((a) => a.code === '440000')?.name).toBe('Leveranciers');
    expect(fr.find((a) => a.code === '440000')?.name).toBe('Fournisseurs');
    expect(beAdapter.getStandardTaxCategories({ locale: 'fr-BE' })[0].name).toBe('TVA 21 %');
    expect(new Set(nl.map((a) => a.code)).size).toBe(nl.length);
  });

  it('has an account for every role the postings look up', () => {
    const roles = beAdapter.getChartOfAccountsTemplate().map((a) => a.systemRole);
    const needed: SystemAccountRole[] = [
      'accounts_receivable', 'accounts_payable', 'tax_payable', 'tax_input', 'sales_revenue', 'general_expense',
      'bad_debt_expense', 'retained_earnings', 'realized_fx_gain', 'realized_fx_loss', 'rounding',
      'transfers_in_transit', 'private', 'director_current_account', 'fixed_assets', 'accumulated_depreciation',
      'depreciation_expense', 'payroll_wages_expense', 'payroll_tax_expense', 'payroll_liabilities',
    ];
    for (const role of needed) expect(roles.filter((r) => r === role), role).toHaveLength(1);
  });

  it('writes the invoice in Dutch, French or English', () => {
    const invoice = (locale: string) => beAdapter.getInvoiceRequirements(locale).labels.invoice;
    expect([invoice('nl-BE'), invoice('fr-BE'), invoice('en-GB')]).toEqual(['Factuur', 'Facture', 'Invoice']);
  });
});
