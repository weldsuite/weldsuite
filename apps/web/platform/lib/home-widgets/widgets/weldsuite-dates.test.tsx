import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { DueDateItem, DueDates } from '@/lib/api/domains/weldbooks';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const m = vi.hoisted(() => ({
  can: true,
  installed: [] as { appCode: string }[],
  books: {} as { data?: unknown; isLoading?: boolean; isError?: boolean },
  sign: {} as { data?: unknown; isLoading?: boolean; isError?: boolean },
  booksOptions: undefined as unknown,
  signOptions: undefined as unknown,
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.can, useCanAny: () => m.can }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: m.installed, isLoading: false }) }));
vi.mock('@/hooks/queries/use-weldbooks-due-dates-queries', () => ({
  useAccountingDueDates: (_days: number, options: unknown) => {
    m.booksOptions = options;
    return m.books;
  },
}));
vi.mock('@/hooks/queries/use-weldsign-queries', () => ({
  useExpiringSignEnvelopes: (_days: number, options: unknown) => {
    m.signOptions = options;
    return m.sign;
  },
}));

import { weldsuiteDatesWidget } from './weldsuite-dates';

const item = (over: Partial<DueDateItem>): DueDateItem => ({
  kind: 'invoice',
  id: 'inv_1',
  title: 'Acme',
  reference: 'INV-1',
  amount: '100.00',
  currency: 'EUR',
  periodType: null,
  periodStart: null,
  periodEnd: null,
  dueDate: '2027-01-10',
  overdue: false,
  ...over,
});
const vat = (over: Partial<DueDateItem> = {}) =>
  item({
    kind: 'vat_return',
    id: null,
    title: null,
    reference: null,
    amount: null,
    currency: null,
    periodType: 'quarterly',
    periodStart: '2026-10-01',
    periodEnd: '2026-12-31',
    dueDate: '2027-01-31',
    ...over,
  });
const dates = (items: DueDateItem[], overdueInvoices: DueDates['overdueInvoices'] = null): DueDates => ({
  today: '2027-01-05',
  until: '2027-02-04',
  overdueInvoices,
  items,
});
const envelope = { id: 'env_1', title: 'NDA', expiresAt: '2027-01-08T12:00:00Z', recipients: { signed: 1, signers: 3, cc: 0 } };

function show(maxCount = 10) {
  const { HomeRender } = weldsuiteDatesWidget;
  render(<HomeRender settings={{ maxCount }} />);
  return screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-05T12:00:00Z'), toFake: ['Date'] });
  m.can = true;
  m.installed = [{ appCode: 'weldbooks' }, { appCode: 'weldsign' }];
  m.books = { data: dates([]) };
  m.sign = { data: [] };
});
afterEach(() => vi.useRealTimers());

describe('Important dates', () => {
  it('puts invoices, VAT returns and expiring requests in one list, soonest first', () => {
    m.books = {
      data: dates([item({}), vat()], { count: 3, amount: '250.00', currency: 'EUR', oldestDueDate: '2026-11-01' }),
    };
    m.sign = { data: [envelope] };
    const rows = show();
    expect(rows.map(([, href]) => href)).toEqual([
      '/weldbooks/invoices?show=overdue',
      '/weldsign/env_1',
      '/weldbooks/invoices?stack=invoice:inv_1',
      '/weldbooks/vat',
    ]);
    expect(rows[0][0]).toMatch(/^3 overdue invoices.*Nov.*250/);
    expect(rows[1][0]).toMatch(/^NDASignature request expires, 1 of 3 signed.*Jan/);
    expect(rows[2][0]).toMatch(/^AcmeInvoice INV-1.*Jan.*100/);
    expect(rows[3][0]).toMatch(/^VAT return Q4 2026.*31/);
  });

  it('copes with what a record lacks', () => {
    m.books = {
      data: dates([item({ title: null, reference: null })], {
        count: 1,
        amount: null,
        currency: 'EUR',
        oldestDueDate: '2026-12-20',
      }),
    };
    m.sign = { data: [{ ...envelope, title: '' }, { ...envelope, id: 'env_2', expiresAt: null }] };
    const rows = show();
    expect(rows).toHaveLength(3);
    expect(rows[0][0]).toMatch(/^1 overdue invoice\D.*—$/);
    expect(rows[1][0]).toMatch(/^Untitled/);
    expect(rows[2][0]).toMatch(/^Untitled.*100/);
  });

  it('opens a calculated return, and names a month by its name', () => {
    m.books = {
      data: dates([
        vat({ id: 'vat_1', title: 'Q3 2026 (suppletie)' }),
        vat({ periodType: 'monthly', periodStart: '2026-12-01' }),
        vat({ periodType: 'yearly', periodStart: '2026-01-01', dueDate: '2027-03-31' }),
        item({ kind: 'tax', id: 'est:1', title: 'Estimated tax Q4', dueDate: '2027-01-15' }),
      ]),
    };
    const rows = show();
    expect(rows[0]).toEqual([expect.stringContaining('Estimated tax Q4'), '/weldbooks/tax-calendar']);
    expect(rows[1]).toEqual([expect.stringContaining('VAT return Q3 2026 (suppletie)'), '/weldbooks/vat?stack=vat_return:vat_1']);
    expect(rows[2][0]).toContain('VAT return December 2026');
    expect(rows[3][0]).toMatch(/^VAT return 2026/);
  });

  it('lists the One-Stop Shop return next to the VAT return', () => {
    m.books = { data: dates([vat(), vat({ kind: 'oss_return' }), vat({ kind: 'eu_kor_return' })]) };
    const rows = show();
    expect(rows.map(([, href]) => href)).toEqual(['/weldbooks/vat', '/weldbooks/vat/oss', '/weldbooks/vat/eu-kor']);
    expect(rows[2][0]).toMatch(/^EU-KOR statement Q4 2026Send by this date.*31/);
    expect(rows[1][0]).toMatch(/^OSS return Q4 2026File and pay by this date.*31/);
  });

  it('keeps a VAT return and a request in sight among many invoices', () => {
    m.books = { data: dates([...Array.from({ length: 9 }, (_, i) => item({ id: `inv_${i}` })), vat()]) };
    m.sign = { data: [envelope] };
    const hrefs = show(5).map(([, href]) => href);
    expect(hrefs).toHaveLength(5);
    expect(hrefs).toContain('/weldbooks/vat');
    expect(hrefs).toContain('/weldsign/env_1');
  });

  it('picks no more rows than the card shows, so the last ones are not cut off', () => {
    m.books = { data: dates([...Array.from({ length: 9 }, (_, i) => item({ id: `inv_${i}` })), vat()]) };
    const hrefs = show(20).map(([, href]) => href);
    expect(hrefs).toHaveLength(7);
    expect(hrefs).toContain('/weldbooks/vat');
  });

  it('asks only the apps the workspace has and the member may read', () => {
    m.installed = [{ appCode: 'weldsign' }];
    show();
    expect(m.booksOptions).toEqual({ enabled: false });
    expect(m.signOptions).toEqual({ enabled: true });
    expect(screen.getByText('No dates coming up')).toBeInTheDocument();
    m.can = false;
    show();
    expect(m.signOptions).toEqual({ enabled: false });
  });

  it('says so when an app could not be read, next to what it has', () => {
    m.books = { isError: true };
    m.sign = { data: [envelope] };
    expect(show()).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load');
  });

  it('never looks empty when nothing could be read', () => {
    m.books = { isError: true };
    show();
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load');
    expect(screen.queryByText('No dates coming up')).toBeNull();
  });
});
