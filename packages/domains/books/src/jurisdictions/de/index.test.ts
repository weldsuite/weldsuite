import { describe, expect, it } from 'vitest';
import { getAdapter, listJurisdictions } from '../registry';
import type { SystemAccountRole } from '../types';
import { deAdapter } from './index';

describe('Germany', () => {
  it('is registered with a VAT report and none of the Dutch modules', () => {
    expect(getAdapter('de')).toBe(deAdapter);
    const features = listJurisdictions().find((j) => j.code === 'DE')?.features;
    expect(features).toMatchObject({ vatReport: true, vatReturn: false, icp: false, xafExport: false });
  });

  it('checks the VAT ID and the tax number', () => {
    const vat = (value: string) => deAdapter.validateTaxIdentifier('vatNumber', value);
    expect(vat('de 136 695 976')).toEqual({ valid: true, formatted: 'DE136695976' });
    expect(vat('136695976').formatted).toBe('DE136695976');
    expect(vat('DE136695978').valid).toBe(false);
    expect(vat('DE036695976').valid).toBe(false);
    const tax = (value: string) => deAdapter.validateTaxIdentifier('registrationNumber', value);
    expect(tax(' 21/815/08150 ')).toEqual({ valid: true, formatted: '21/815/08150' });
    expect(tax('2181508150').valid).toBe(true);
    expect(tax('9181/815/08155').valid).toBe(false);
  });

  it('has an account for every role the postings look up', () => {
    const chart = deAdapter.getChartOfAccountsTemplate();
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

  it('writes the invoice in German or English', () => {
    const labels = (locale: string) => deAdapter.getInvoiceRequirements(locale).labels;
    expect([labels('de-DE').creditNote, labels('nl-NL').invoice]).toEqual(['Rechnungskorrektur', 'Invoice']);
  });

  it('charges no German VAT on services outside the EU, and exports goods', () => {
    const category = (productType: 'goods' | 'service') =>
      deAdapter.resolveTaxRate({ buyerCountry: 'CH', isB2B: true, productType }).taxCategoryCode;
    expect([category('service'), category('goods')]).toEqual(['outside_scope', 'export_goods']);
    expect(deAdapter.resolveTaxRate({ isB2B: false }).rate).toBe('19.00');
  });
});
