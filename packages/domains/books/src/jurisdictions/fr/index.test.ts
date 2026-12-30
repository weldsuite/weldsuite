import { describe, expect, it } from 'vitest';
import { getAdapter, listJurisdictions } from '../registry';
import type { SystemAccountRole } from '../types';
import { frAdapter } from './index';

describe('France', () => {
  it('is registered with a VAT report and none of the Dutch modules', () => {
    expect(getAdapter('fr')).toBe(frAdapter);
    const features = listJurisdictions().find((j) => j.code === 'FR')?.features;
    expect(features).toMatchObject({ vatReport: true, vatReturn: false, icp: false, xafExport: false });
  });

  it('checks the VAT number, the SIREN and the SIRET', () => {
    const vat = (value: string) => frAdapter.validateTaxIdentifier('vatNumber', value);
    expect(vat('fr 44 732 829 320')).toEqual({ valid: true, formatted: 'FR44732829320' });
    // A key with a letter in it does not follow from the SIREN.
    expect(vat('FRK7732829320').valid).toBe(true);
    for (const wrong of ['FR45732829320', 'FR44732829321', 'FRO1732829320', '732829320', '']) expect(vat(wrong).valid, wrong).toBe(false);
    const siren = (value: string) => frAdapter.validateTaxIdentifier('registrationNumber', value);
    expect(siren('732 829 320')).toEqual({ valid: true, formatted: '732829320' });
    expect(siren('732 829 320 00074').formatted).toBe('73282932000074');
    for (const wrong of ['732829321', '73282932000075', '7328293200007']) expect(siren(wrong).valid, wrong).toBe(false);
  });

  it('has an account for every role the postings look up', () => {
    const chart = frAdapter.getChartOfAccountsTemplate();
    expect(new Set(chart.map((a) => a.code)).size).toBe(chart.length);
    const roles = chart.map((a) => a.systemRole);
    const needed: SystemAccountRole[] = [
      'accounts_receivable', 'accounts_payable', 'tax_payable', 'tax_input', 'sales_revenue', 'general_expense',
      'bad_debt_expense', 'retained_earnings', 'realized_fx_gain', 'realized_fx_loss', 'rounding',
      'transfers_in_transit', 'private', 'director_current_account', 'fixed_assets', 'accumulated_depreciation',
      'depreciation_expense', 'payroll_wages_expense', 'payroll_tax_expense', 'payroll_liabilities',
    ];
    for (const role of needed) expect(roles.filter((r) => r === role), role).toHaveLength(1);
  });

  it('writes the invoice in French or English', () => {
    const labels = (locale: string) => frAdapter.getInvoiceRequirements(locale).labels;
    expect([labels('fr-FR').creditNote, labels('nl-NL').invoice]).toEqual(['Avoir', 'Invoice']);
  });

  it('charges no French VAT on services outside the EU, and exports goods', () => {
    const category = (productType: 'goods' | 'service') =>
      frAdapter.resolveTaxRate({ buyerCountry: 'CH', isB2B: true, productType }).taxCategoryCode;
    expect([category('service'), category('goods')]).toEqual(['outside_scope', 'export_goods']);
    expect(frAdapter.resolveTaxRate({ isB2B: false }).rate).toBe('20.00');
  });
});
