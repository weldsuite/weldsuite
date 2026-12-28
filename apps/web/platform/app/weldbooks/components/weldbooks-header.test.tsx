import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  pathname: '/weldbooks',
  search: '',
  segments: [] as Array<{ label: string; href?: string }>,
  tax: 'vat',
}));

vi.mock('@/lib/router', () => ({
  usePathname: () => env.pathname,
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/weldbooks/use-jurisdiction', () => ({ useCurrentJurisdiction: () => ({ terminology: { tax: env.tax } }) }));
vi.mock('@/components/breadcrumb-header', () => ({
  BreadcrumbHeader: ({ segments }: { segments: Array<{ label: string }> }) => {
    env.segments = segments;
    return null;
  },
}));

import { WeldbooksHeader } from './weldbooks-header';

const labelsFor = (pathname: string) => {
  env.pathname = pathname;
  render(<WeldbooksHeader />);
  return env.segments.map((s) => s.label);
};

describe('WeldbooksHeader breadcrumbs', () => {
  beforeEach(() => {
    env.segments = [];
    env.search = '';
    env.tax = 'vat';
  });

  it('puts the new-supplier form under Suppliers, the new-customer form under Customers', () => {
    env.search = 'role=supplier';
    expect(labelsFor('/weldbooks/customers/add')).toEqual(['WeldBooks', 'Suppliers', en.accounting.header.add]);
    env.search = '';
    expect(labelsFor('/weldbooks/customers/add')).toEqual(['WeldBooks', 'Customers', en.accounting.header.add]);
  });

  it('names the pages that used to fall back to their URL', () => {
    expect(labelsFor('/weldbooks/received-nfe')).toEqual(['WeldBooks', en.navigation.moduleSidebar.weldbooks.receivedNfe]);
    expect(labelsFor('/weldbooks/dashboard/builder')).toEqual(['WeldBooks', 'Overview', 'Dashboard builder']);
    expect(labelsFor('/weldbooks/settings/invoice-templates')).toEqual(['WeldBooks', 'Settings', 'Invoice templates']);
    expect(labelsFor('/weldbooks/banking/feeds/callback')).toEqual(['WeldBooks', 'Bank accounts', 'Bank feeds', 'Bank connection']);
  });

  it('has the name of the menu for a page of the menu', () => {
    const nav = en.navigation.moduleSidebar.weldbooks;
    expect(labelsFor('/weldbooks/documents')).toEqual(['WeldBooks', nav.inbox]);
    expect(labelsFor('/weldbooks/accounts')).toEqual(['WeldBooks', nav.chartOfAccounts]);
    expect(labelsFor('/weldbooks/reports/profit-loss')).toEqual(['WeldBooks', 'Reports', nav.profitLoss]);
    expect(labelsFor('/weldbooks/purchases/pay')).toEqual(['WeldBooks', 'Purchases', nav.payBills]);
  });

  it("names the tax return after the country's own tax", () => {
    expect(labelsFor('/weldbooks/vat')).toEqual(['WeldBooks', 'VAT returns']);
    env.tax = 'gst';
    expect(labelsFor('/weldbooks/vat')).toEqual(['WeldBooks', 'GST returns']);
    env.tax = 'tributos';
    expect(labelsFor('/weldbooks/vat')).toEqual(['WeldBooks', 'Taxes (apuração)']);
  });

  it('calls the banking page "Bank accounts" and the 1099 page by its title', () => {
    expect(labelsFor('/weldbooks/banking')).toEqual(['WeldBooks', 'Bank accounts']);
    expect(labelsFor('/weldbooks/form-1099')).toEqual(['WeldBooks', en.weldbooksUs.form1099.center.title]);
  });

  it('links only the crumbs that have a page: there is none at /purchases or /time', () => {
    labelsFor('/weldbooks/purchases/pay');
    expect(env.segments.map((s) => s.href)).toEqual(['/weldbooks', undefined, undefined]);
    labelsFor('/weldbooks/time/unbilled');
    expect(env.segments.map((s) => s.href)).toEqual(['/weldbooks', undefined, undefined]);
    labelsFor('/weldbooks/invoices/add');
    expect(env.segments.map((s) => s.href)).toEqual(['/weldbooks', '/weldbooks/invoices', undefined]);
  });
});
