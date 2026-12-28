import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { Domain } from '@weldsuite/core-api-client/schemas/domains';

const env = vi.hoisted(() => ({
  canUpdate: true,
  isOwner: false,
  domainPurchase: true,
  forwarding: false,
  searchParams: new URLSearchParams(),
  createRecord: vi.fn(),
  deleteRecord: vi.fn(),
  toggleAutoRenew: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({
    can: (permission: string) => (permission === 'domains:update' ? env.canUpdate : true),
    isOwner: env.isOwner,
  }),
}));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isFeatureAvailable: (feature: string) => (feature === 'domain-purchase' ? env.domainPurchase : true),
}));
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  useSearchParams: () => env.searchParams,
}));
vi.mock('@/contexts/breadcrumb-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/breadcrumb-context')>()),
  useBreadcrumbs: () => undefined,
}));
vi.mock('@/hooks/queries/use-host-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    getDnsRecordLocks: () => [],
    isDnsRecordLocked: () => false,
    useToggleAutoRenew: () => ({ mutate: vi.fn(), mutateAsync: env.toggleAutoRenew, isPending: false }),
    useCreateDnsRecord: () => ({ mutate: vi.fn(), mutateAsync: env.createRecord, isPending: false }),
    useUpdateDnsRecord: mutation,
    useDeleteDnsRecord: () => ({ mutate: vi.fn(), mutateAsync: env.deleteRecord, isPending: false }),
    useDomainForwardingAvailable: () => env.forwarding,
    useDomainCertificates: () => ({ data: [], isPending: false, isError: false }),
  };
});
vi.mock('@/components/objects/domain/domain-verification-card', () => ({ DomainVerificationCard: () => null }));
vi.mock('@/app/weldhost/components/used-by-weldreach-badge', () => ({ UsedByWeldReachBadge: () => null }));
vi.mock('@/app/weldhost/components/domain-forwards', () => ({
  DomainForwards: ({ domainName }: { domainName: string }) => <p>{`forwards of ${domainName}`}</p>,
}));
vi.mock('@/app/weldhost/components/remove-domain-dialog', () => ({ RemoveDomainDialog: () => null }));
// The dialog itself (charge, checkout, billing details) has its own tests;
// here only whether the page opens it, and for which domain.
vi.mock('@/app/weldhost/components/renew-domain-dialog', () => ({
  RenewDomainDialog: ({ domain }: { domain: { fullDomain?: string } | null }) =>
    domain ? <div role="dialog">{`renew ${domain.fullDomain}`}</div> : null,
}));
// The list itself has its own tests; here only whether its tab opens it.
vi.mock('@/app/weldhost/components/domain-certificates', () => ({
  DomainCertificates: ({ domainId }: { domainId: string }) => <p>{`certificates of ${domainId}`}</p>,
}));

import { DomainDetailContent } from './domain-detail-content';
import { expiredLabel } from '@/app/weldhost/lib/domain-text';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const td = en.host.domainDetail;

function domain(overrides: Record<string, unknown> = {}): Domain {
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
  } as unknown as Domain;
}

function renderPage(row: Domain = domain()) {
  renderWithProviders(
    <DomainDetailContent domain={row} dnsZone={null} dnsRecords={[]} dnsTemplates={[]} />,
  );
}

async function openMenu(row?: Domain) {
  renderPage(row);
  await userEvent.click(screen.getByRole('button', { name: td.moreActions }));
  // The menu is open once its last fixed item shows.
  await screen.findByRole('menuitem', { name: td.visitDomain });
}

describe('DomainDetailContent Renew now', () => {
  beforeEach(() => {
    env.canUpdate = true;
    env.isOwner = false;
    env.domainPurchase = true;
    env.searchParams = new URLSearchParams();
  });

  it('offers Renew now for a registered domain and opens the renew dialog for it', async () => {
    await openMenu();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: td.renewNow }));
    expect(screen.getByRole('dialog')).toHaveTextContent('renew getacme.com');
  });

  it('offers it for an expired domain too', async () => {
    await openMenu(domain({ status: 'expired' }));
    expect(screen.getByRole('menuitem', { name: td.renewNow })).toBeInTheDocument();
  });

  it('offers it to the owner without the update permission', async () => {
    env.canUpdate = false;
    env.isOwner = true;
    await openMenu();
    expect(screen.getByRole('menuitem', { name: td.renewNow })).toBeInTheDocument();
  });

  it('not without permission to update domains', async () => {
    env.canUpdate = false;
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });

  it('not when the install does not sell domains', async () => {
    env.domainPurchase = false;
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });

  it('not for a domain registered elsewhere', async () => {
    await openMenu(domain({ registrar: 'GoDaddy' }));
    expect(screen.queryByRole('menuitem', { name: td.renewNow })).not.toBeInTheDocument();
  });
});

describe('DomainDetailContent Add Record', () => {
  it('says what an A record needs instead of sending a hostname', async () => {
    renderWithProviders(
      <DomainDetailContent
        domain={domain()}
        dnsZone={null}
        dnsRecords={[]}
        dnsTemplates={[]}
        initialUiState={{ showAddRecord: true }}
      />,
    );
    await userEvent.type(screen.getByPlaceholderText('getacme.com'), '@');
    await userEvent.type(screen.getByPlaceholderText(td.ipOrHostname), 'SMTP.GOOGLE.COM{Enter}');

    expect(toast.error).toHaveBeenCalledWith(td.invalidIpv4);
    expect(env.createRecord).not.toHaveBeenCalled();
  });
});

describe('DomainDetailContent DNS records', () => {
  it('deletes a record only once confirmed', async () => {
    const record = { id: 'dns_1', type: 'A', name: 'shop', content: '192.0.2.1', ttl: 3600 };
    renderWithProviders(
      <DomainDetailContent
        domain={domain()}
        dnsZone={{ provider: 'hetzner', externalZoneId: 'zone_1' } as never}
        dnsRecords={[record] as never}
        dnsTemplates={[]}
      />,
    );
    const question = { name: td.deleteConfirm.replace('{type}', 'A').replace('{name}', 'shop') };
    // The bin has no name of its own; it follows the row's Edit.
    const bin = screen.getByRole('button', { name: td.edit }).nextElementSibling!;
    await userEvent.click(bin);
    await screen.findByRole('dialog', question);
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(env.deleteRecord).not.toHaveBeenCalled();

    await userEvent.click(bin);
    await screen.findByRole('dialog', question);
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.delete }));
    await waitFor(() => expect(env.deleteRecord).toHaveBeenCalledOnce());
  });
});

describe('DomainDetailContent Forwarding', () => {
  afterEach(() => {
    env.forwarding = false;
  });

  it('has the tab where the install forwards domains', async () => {
    env.forwarding = true;
    renderPage();
    await userEvent.click(screen.getByText(en.host.domainForwards.tab));
    expect(screen.getByText('forwards of getacme.com')).toBeInTheDocument();
  });

  it('has none where it does not', () => {
    renderPage();
    expect(screen.queryByText(en.host.domainForwards.tab)).not.toBeInTheDocument();
  });
});

describe('DomainDetailContent after a renewal payment', () => {
  const replaceState = vi.spyOn(window.history, 'replaceState');

  beforeEach(() => {
    env.canUpdate = true;
    env.isOwner = false;
    env.domainPurchase = true;
    vi.mocked(toast.success).mockClear();
    replaceState.mockClear();
  });

  afterEach(() => {
    env.searchParams = new URLSearchParams();
  });

  it('says the payment came in and drops ?renewal from the address', () => {
    env.searchParams = new URLSearchParams('renewal=success');
    renderPage();
    expect(toast.success).toHaveBeenCalledWith(td.renewPaymentReceived);
    expect(replaceState).toHaveBeenCalledWith({}, '', '/weldhost/domains/dom_1');
  });

  it('says nothing without it', () => {
    renderPage();
    expect(toast.success).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe('DomainDetailContent SSL certificates', () => {
  it('opens the certificates of the domain from their tab', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: td.certificates.tab }));
    expect(screen.getByText('certificates of dom_1')).toBeInTheDocument();
  });
});

describe('DomainDetailContent automatic renewal', () => {
  const openSettings = async () => {
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: td.settings }));
    return screen.getByRole('switch', { name: td.autoRenewalTitle });
  };

  it('saves as soon as the switch changes, without a Save button', async () => {
    env.toggleAutoRenew.mockResolvedValue({});
    await userEvent.click(await openSettings());
    expect(env.toggleAutoRenew).toHaveBeenCalledWith({ domainId: 'dom_1', enabled: false });
    expect(toast.success).toHaveBeenCalledWith(td.settingsSaved);
  });

  it('goes back when saving fails', async () => {
    env.toggleAutoRenew.mockRejectedValue(new Error('503'));
    const renewal = await openSettings();
    await userEvent.click(renewal);
    expect(toast.error).toHaveBeenCalledWith(td.failedToSaveSettings);
    expect(renewal).toBeChecked();
  });
});

describe('DomainDetailContent expiry', () => {
  const inDays = (days: number) => new Date(Date.now() + (days + Math.sign(days) * 0.1) * 86_400_000).toISOString();

  beforeEach(() => {
    env.canUpdate = true;
    env.domainPurchase = true;
  });

  it('says how long ago the domain expired', () => {
    renderPage(domain({ expiresAt: inDays(-5) }));
    expect(screen.getAllByText(expiredLabel(-5, en.host)).length).toBeGreaterThan(0);
  });

  it('opens the renew dialog from the notice in the settings', async () => {
    renderPage(domain({ expiresAt: inDays(-5), autoRenew: false }));
    await userEvent.click(screen.getAllByText(td.settings)[0]!);
    await userEvent.click(screen.getByRole('button', { name: td.renewNow }));
    expect(screen.getByRole('dialog')).toHaveTextContent('renew getacme.com');
  });
});
