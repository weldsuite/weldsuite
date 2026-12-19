import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DomainPricingRow } from '@/lib/domain-pricing-data';
import { DomainPricingPage } from './view';

// The server functions and the router hook need the running app; the page
// only renders them.
vi.mock('@/actions/domain-pricing', () => ({
  applyDomainPricingMarkup: vi.fn(),
  createDomainPricing: vi.fn(),
  importDomainPricing: vi.fn(),
  updateDomainPricingMarkup: vi.fn(),
  updateDomainPricingRenewal: vi.fn(),
}));
vi.mock('@/lib/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const row = (tld: string, overrides: Partial<DomainPricingRow> = {}): DomainPricingRow => ({
  id: `dp_${tld}`,
  tld,
  registrationPrice: '10.00',
  renewalPrice: '12.00',
  transferPrice: '9.00',
  currency: 'EUR',
  isActive: true,
  isPopular: false,
  markupAmount: null,
  markupPercent: null,
  registrar: 'realtimeregister',
  updatedAt: '2026-12-17T10:00:00.000Z',
  ...overrides,
});

const rows = [row('com', { isPopular: true, markupPercent: '20' }), row('nl', { markupAmount: 150 }), row('xyz', { isActive: false })];
const stats = { total: 3, active: 2, popular: 1 };

const page = (props: Partial<Parameters<typeof DomainPricingPage>[0]> = {}) =>
  renderToStaticMarkup(<DomainPricingPage rows={rows} stats={stats} canWrite {...props} />);

describe('DomainPricingPage', () => {
  it('lists every TLD with its wholesale, customer, renewal and transfer price', () => {
    const html = page();
    expect(html).toContain('Domain pricing');
    expect(html).toContain('.com');
    expect(html).toContain('.nl');
    expect(html).toContain('.xyz');
    // .com: €10.00 wholesale, 20% margin → €12.00 to register; €14.40 to renew,
    // rounded up to €15.00.
    expect(html).toContain('€10.00');
    expect(html).toContain('€15.00');
    expect(html).toContain('+20%');
    // .nl: €1.50 margin → €11.50 to register, rounded up to €12.00; €14.00 to renew.
    expect(html).toContain('+€1.50');
    expect(html).toContain('€14.00');
    expect(html).toContain('€9.00');
    expect(html).toContain('popular');
    expect(html).toContain('inactive');
  });

  it('counts the catalogue', () => {
    const html = page();
    expect(html).toContain('Catalog');
    expect(html).toMatch(/Active<\/p><p[^>]*>2</);
    expect(html).toMatch(/Popular<\/p><p[^>]*>1</);
  });

  it('filters by TLD in a labelled search field', () => {
    const html = page();
    expect(html).toMatch(/<search/);
    expect(html).toContain('for="domain-pricing-tld-filter"');
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toContain('autoCorrect="off"');
  });

  it('gives staff who may write the import, the margins and the renewal prices', () => {
    const html = page();
    expect(html).toContain('Sync from Realtime Register');
    expect(html).toContain('Set margin');
    expect(html).toContain('Add TLD');
    expect(html).toContain('aria-label="Edit margin for .com"');
    expect(html).toContain('aria-label="Edit renewal price for .nl"');
  });

  it('shows a viewer the same prices without a button to change them', () => {
    const html = page({ canWrite: false });
    expect(html).toContain('€15.00');
    expect(html).not.toContain('Sync from Realtime Register');
    expect(html).not.toContain('Add TLD');
    expect(html).not.toContain('aria-label="Edit margin');
  });

  it('says how to fill an empty catalogue, and offers no margin to set on it', () => {
    const html = page({ rows: [], stats: { total: 0, active: 0, popular: 0 } });
    expect(html).toContain('No domain pricing yet. Sync from Realtime Register to populate the catalog.');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Set margin/);
  });
});
