import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LicenceStatus } from '@/lib/licence';
import { LicencePage } from './view';

// The form's server function and router hook need the running app; the page
// itself only renders them.
vi.mock('@/actions/licence', () => ({ applyLicence: vi.fn() }));
vi.mock('@/lib/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const details = {
  id: 'lic_1',
  keyId: 'weldsuite-2027-1',
  customer: 'Acme BV',
  edition: 'enterprise',
  seats: 25,
  modules: ['weldcrm', 'welddesk'],
  support: 'premium',
  lts: true,
  issuedAt: '2026-12-05T00:00:00Z',
  notBefore: '2026-12-05T00:00:00Z',
  expiresAt: '2027-12-05T00:00:00Z',
  readOnlyAt: '2028-01-04T00:00:00Z',
};

const valid: LicenceStatus = {
  state: 'valid',
  source: 'database',
  licence: details,
  daysLeft: 12,
  seatsUsed: 9,
  updatedAt: '2026-12-05T10:00:00Z',
  updatedBy: 'ops@example.com',
};

const community: LicenceStatus = {
  state: 'community',
  source: 'none',
  licence: null,
  daysLeft: null,
  seatsUsed: 3,
  updatedAt: null,
  updatedBy: null,
};

const page = (status: LicenceStatus, canWrite = true) =>
  renderToStaticMarkup(<LicencePage canWrite={canWrite} licence={{ kind: 'ok', data: status }} />);

describe('LicencePage', () => {
  it('shows every claim of an applied licence, who applied it, and the form', () => {
    const html = page(valid);
    expect(html).toContain('Install licence');
    expect(html).toContain('Valid');
    expect(html).toContain('The licence applies install-wide.');
    expect(html).toContain('Acme BV');
    expect(html).toContain('weldsuite-2027-1');
    expect(html).toContain('9 of 25');
    expect(html).toContain('ops@example.com');
    expect(html).toContain('Applied in this console');
    expect(html).toContain('Licence token');
    expect(html).not.toContain('role="alert"');
  });

  it('shows a community install without licence fields', () => {
    const html = page(community);
    expect(html).toContain('Community');
    expect(html).toContain('No licence file: no caps, every module.');
    expect(html).not.toContain('Customer');
    expect(html).not.toContain('Applied by');
    expect(html).toContain('Licence token');
  });

  it('raises the grace period and the read-only state as alerts', () => {
    const grace = page({ ...valid, state: 'grace', daysLeft: 20 });
    expect(grace).toContain('role="alert"');
    expect(grace).toContain('Grace period');
    expect(grace).toContain('Everything keeps working until');

    const expired = page({ ...valid, state: 'expired', daysLeft: null });
    expect(expired).toContain('role="alert"');
    expect(expired).toContain('the whole install is read-only');
  });

  it('explains instead of offering the form when the Secret holds the licence', () => {
    const html = page({ ...valid, source: 'environment', updatedAt: null, updatedBy: null });
    expect(html).toContain('This install reads its licence from the environment');
    expect(html).not.toContain('Licence token');
    expect(html).not.toContain('Applied by');
  });

  it('keeps the form from viewers', () => {
    const html = page(valid, false);
    expect(html).toContain('Your account has read-only access');
    expect(html).not.toContain('Licence token');
  });

  it('says why when the licence cannot be loaded', () => {
    expect(renderToStaticMarkup(<LicencePage canWrite licence={{ kind: 'not_configured' }} />)).toContain(
      'internal API is not configured for this console',
    );
    expect(
      renderToStaticMarkup(<LicencePage canWrite licence={{ kind: 'error', message: 'The server answered 502.' }} />),
    ).toContain('The licence could not be loaded: The server answered 502.');
  });
});
