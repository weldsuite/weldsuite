import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  domain: null as Record<string, unknown> | null,
  canUpdate: true,
  domainPurchase: true,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: () => true, isOwner: false }),
  useCan: (permission: string) => (permission === 'weldhost:domains:update' ? env.canUpdate : true),
}));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isFeatureAvailable: (feature: string) => (feature === 'domain-purchase' ? env.domainPurchase : true),
}));
vi.mock('@weldsuite/ui/components/drawer-field-settings', () => ({ DrawerFieldSettings: () => null }));
vi.mock('@weldsuite/ui/components/entity-detail-view', () => ({
  EntityDetailView: ({
    title,
    actions,
    tabs,
    children,
  }: {
    title: ReactNode;
    actions: ReactNode;
    tabs: ReactNode;
    children: ReactNode;
  }) => (
    <div>
      <header>
        {title}
        {actions}
      </header>
      {tabs}
      <main>{children}</main>
    </div>
  ),
}));
vi.mock('@/components/object-panel', () => import('@/components/objects/_shared/object-panel-test-mock'));
vi.mock('@/components/entity-audit-panel', () => ({ EntityAuditPanel: () => null }));
vi.mock('@/components/entity-chat/entity-chat', () => ({ EntityChat: () => null }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./domain-dns-tab', () => ({ DomainDnsTab: () => null }));
vi.mock('./domain-verification-card', () => ({ DomainVerificationCard: () => null }));
vi.mock('./use-domain-data', () => ({ useDeleteDomain: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/hooks/queries/use-host-queries', () => ({
  useDomain: () => ({ data: env.domain ? { data: env.domain } : undefined, isLoading: false, isError: false }),
  useDomainForwardingAvailable: () => false,
  useDnsZones: () => ({ data: { data: null }, isLoading: false }),
  useDnsRecords: () => ({ data: undefined, isLoading: false }),
  useRefreshZoneStatus: () => undefined,
  useDomainCertificates: () => ({ data: [] }),
  useToggleAutoRenew: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
// The dialog itself (charge, checkout, billing details) is the full page's;
// here only whether the panel opens it, and for which domain.
vi.mock('@/app/weldhost/components/renew-domain-dialog', () => ({
  RenewDomainDialog: ({ domain }: { domain: { fullDomain?: string } | null }) =>
    domain ? <div role="dialog">{`renew ${domain.fullDomain}`}</div> : null,
}));
// The list itself has its own tests; here only whether its tab opens it.
vi.mock('@/app/weldhost/components/domain-certificates', () => ({
  DomainCertificates: ({ domainId }: { domainId: string }) => <p>{`certificates of ${domainId}`}</p>,
}));

import { DomainPanel } from './domain-panel';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const td = en.host.domainDetail;

function domain(overrides: Record<string, unknown> = {}) {
  return {
    id: 'dom_1',
    name: 'getacme',
    tld: 'com',
    fullDomain: 'getacme.com',
    registrar: 'WeldSuite',
    status: 'active',
    autoRenew: true,
    expiresAt: '2027-03-01T00:00:00.000Z',
    nameservers: [],
    ...overrides,
  };
}

async function openMenu() {
  renderWithProviders(<DomainPanel id="dom_1" isOpen onClose={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: td.moreActions }));
}

describe('DomainPanel Renew now', () => {
  beforeEach(() => {
    env.domain = domain();
    env.canUpdate = true;
    env.domainPurchase = true;
  });

  it('offers Renew now for a registered domain and opens the renew dialog for it', async () => {
    await openMenu();
    await userEvent.click(await screen.findByRole('menuitem', { name: td.renewNow }));
    expect(screen.getByRole('dialog')).toHaveTextContent('renew getacme.com');
  });

  it('offers it for an expired domain too', async () => {
    env.domain = domain({ status: 'expired' });
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: td.renewNow })).toBeInTheDocument();
  });

  it('not without permission to update domains', async () => {
    env.canUpdate = false;
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: td.visitDomain })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });

  it('not when the install does not sell domains', async () => {
    env.domainPurchase = false;
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: td.visitDomain })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });

  it('not for a domain registered elsewhere', async () => {
    env.domain = domain({ registrar: 'GoDaddy' });
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: td.visitDomain })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });

  it('not for a domain whose registration is still pending', async () => {
    env.domain = domain({ status: 'pending' });
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: td.visitDomain })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });
});

describe('DomainPanel SSL certificates', () => {
  it('opens the certificates of the domain from their tab', async () => {
    env.domain = domain();
    renderWithProviders(<DomainPanel id="dom_1" isOpen onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('tab', { name: td.certificates.tab }));
    expect(screen.getByText('certificates of dom_1')).toBeInTheDocument();
  });
});
