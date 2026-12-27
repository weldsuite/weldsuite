import type * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { DomainCertificate } from '@weldsuite/core-api-client/schemas/domains';

const env = vi.hoisted(() => ({ query: {} as Record<string, unknown> }));

vi.mock('@/hooks/queries/use-host-queries', () => ({ useDomainCertificates: () => env.query }));
// No router in this test: the link is a plain one.
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { DomainCertificates } from './domain-certificates';
import { hasValidCertificate } from '@/app/weldhost/lib/certificates';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const tc = en.host.domainDetail.certificates;

function certificate(overrides: Partial<DomainCertificate> = {}): DomainCertificate {
  return {
    hostname: 'forms.getacme.com',
    app: 'weldforms',
    managePath: '/settings/apps/weldforms',
    status: 'active',
    expiresAt: '2027-04-01T12:00:00.000Z',
    renewsAt: '2027-03-02T12:00:00.000Z',
    error: null,
    ...overrides,
  };
}

function render(data: DomainCertificate[]) {
  env.query = { data, isPending: false, isError: false, refetch: vi.fn() };
  renderWithProviders(<DomainCertificates domainId="dom_1" />);
}

describe('DomainCertificates', () => {
  beforeEach(() => {
    env.query = {};
  });

  it('shows each host name with its app, status and expiry', () => {
    render([
      certificate(),
      certificate({
        hostname: 'shop.getacme.com',
        app: 'weldcommerce',
        status: 'renewal_failed',
        error: 'no such host',
      }),
    ]);
    const [forms, shop] = screen.getAllByRole('listitem');
    expect(within(forms).getByText('forms.getacme.com')).toBeInTheDocument();
    expect(within(forms).getByText(tc.status.active)).toBeInTheDocument();
    expect(within(forms).getByText(/2027/)).toBeInTheDocument();
    expect(within(forms).getByRole('link', { name: 'WeldForms' })).toHaveAttribute(
      'href',
      expect.stringContaining('/settings/apps/weldforms'),
    );
    expect(within(shop).getByText(tc.status.renewal_failed)).toBeInTheDocument();
    expect(within(shop).getByText('no such host')).toBeInTheDocument();
  });

  it('says how to get one when nothing is connected', () => {
    render([]);
    expect(screen.getByText(tc.emptyTitle)).toBeInTheDocument();
  });

  it('says when a certificate expired, and gives no date before the first one', () => {
    render([
      certificate({ status: 'expired', expiresAt: '2026-04-15T12:00:00.000Z' }),
      certificate({ hostname: 'new.getacme.com', status: 'issuing', expiresAt: null }),
    ]);
    const [expired, issuing] = screen.getAllByRole('listitem');
    expect(within(expired).getByText(new RegExp(tc.expiredOn.replace('{date}', '.*2026')))).toBeInTheDocument();
    expect(within(issuing).getByText(tc.status.issuing)).toBeInTheDocument();
    expect(within(issuing).queryByText(/20\d\d/)).not.toBeInTheDocument();
  });

  it('shows no list while loading', () => {
    env.query = { data: undefined, isPending: true, isError: false, refetch: vi.fn() };
    renderWithProviders(<DomainCertificates domainId="dom_1" />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByText(tc.emptyTitle)).not.toBeInTheDocument();
  });

  it('says so when they cannot be loaded, and tries again', async () => {
    const refetch = vi.fn();
    env.query = { data: undefined, isPending: false, isError: true, refetch };
    renderWithProviders(<DomainCertificates domainId="dom_1" />);
    expect(screen.getByText(tc.failedToLoad)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalledOnce();
  });
});

describe('hasValidCertificate', () => {
  it('counts a certificate that still serves, renewing or not', () => {
    expect(hasValidCertificate(undefined)).toBe(false);
    expect(hasValidCertificate([certificate({ status: 'issuing' }), certificate({ status: 'expired' })])).toBe(false);
    expect(hasValidCertificate([certificate({ status: 'renewal_failed' })])).toBe(true);
  });
});
