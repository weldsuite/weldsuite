import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DmarcSummary, MailDomainRow } from '@weldsuite/app-api-client/domains/mail-domains';
import { en } from '@weldsuite/i18n/locales/en';
import MailDomainsSettingsPage from './page';

const state = vi.hoisted(() => ({
  settings: { data: undefined as unknown, isLoading: false },
  create: vi.fn(),
  verify: vi.fn(),
  publish: vi.fn(),
  denied: [] as string[],
  ownDomains: true,
  remove: vi.fn(),
  update: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  dmarcAvailable: true,
  dmarc: { data: undefined as unknown, isLoading: false, isError: false },
  mark: vi.fn(),
}));

vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isFeatureAvailable: (feature: string) => feature === 'mail-dmarc-reports' && state.dmarcAvailable,
}));

vi.mock('@/hooks/queries/use-app-settings-queries', () => ({
  useMailAppSettings: () => state.settings,
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useOwnMailDomainsAllowed: () => state.ownDomains,
  useCreateMailDomain: () => ({ mutateAsync: state.create, isPending: false }),
  useVerifyMailDomain: () => ({ mutateAsync: state.verify, isPending: false }),
  usePublishMailDomainDns: () => ({ mutateAsync: state.publish, isPending: false }),
  useDeleteMailDomain: () => ({ mutateAsync: state.remove, isPending: false }),
  useUpdateMailDomain: () => ({ mutateAsync: state.update, isPending: false }),
  useMailDmarcSummary: () => state.dmarc,
  useMarkDmarcSource: () => ({ mutateAsync: state.mark, isPending: false }),
}));

vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => !state.denied.includes(key),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/ui/components/page-loader', () => ({
  PageLoader: () => <div data-testid="page-loader" />,
}));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const td = en.settings.weldmail.domains;

function domain(overrides: Partial<MailDomainRow> = {}): MailDomainRow {
  return {
    id: 'mdom_1',
    domainName: 'acme.nl',
    isActive: true,
    isPrimary: false,
    mailProvider: 'mta',
    sendProvider: 'mta',
    receiveProvider: 'mta',
    maxEmailAccounts: 100,
    currentEmailAccounts: 0,
    dnsStatus: 'pending',
    dnsRecords: [
      {
        type: 'TXT',
        name: '_weldmail-verify.acme.nl',
        value: 'weldmail-verify=tok123',
        purpose: 'verification',
        verified: false,
      },
      {
        type: 'MX',
        name: 'acme.nl',
        value: 'mx.weldsuite.eu',
        priority: 10,
        purpose: 'mx',
        verified: true,
      },
    ],
    verifiedAt: null,
    lastVerificationAttempt: null,
    spfVerified: false,
    dkimVerified: false,
    dmarcVerified: false,
    dkimSelector: 'ws1',
    dkimPublicKey: null,
    cloudflareZoneId: null,
    cloudflareRoutingEnabled: false,
    cloudflareRoutingRuleId: null,
    catchAllEnabled: false,
    catchAllAccountId: null,
    createdAt: '2026-11-11T10:00:00.000Z',
    updatedAt: '2026-11-11T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function summary(overrides: Partial<DmarcSummary> = {}): DmarcSummary {
  return {
    domainId: 'mdom_1',
    domainName: 'acme.nl',
    reportAddress: 'r-abc@dmarc.weldsuite.eu',
    record: {
      state: 'ok',
      found: [],
      policy: null,
      reportsToWeldSuite: true,
      suggested: null,
    },
    period: {
      days: 30,
      from: '2026-10-28T00:00:00.000Z',
      to: '2026-11-27T00:00:00.000Z',
    },
    totals: {
      messages: 200,
      passed: 197,
      dkimAligned: 197,
      spfAligned: 0,
      reports: 4,
      authenticatedReports: 4,
      lastReportAt: '2026-11-26T08:00:00.000Z',
    },
    sources: [],
    reporters: [],
    failures: [],
    advice: {
      current: 'none',
      next: 'quarantine',
      ready: false,
      suggestedRecord: null,
      blockers: [],
    },
    ...overrides,
  };
}

function verifiedSettings() {
  state.settings = {
    data: {
      accounts: [],
      domains: [domain({ dnsStatus: 'verified' })],
      usage: null,
    },
    isLoading: false,
  };
}

function withSummary(data: DmarcSummary) {
  state.dmarc = { data: { data }, isLoading: false, isError: false };
}

beforeEach(() => {
  state.denied = [];
  state.ownDomains = true;
  state.dmarcAvailable = true;
  state.dmarc = { data: undefined, isLoading: false, isError: false };
  state.mark.mockReset();
  state.settings = {
    data: { accounts: [], domains: [domain()], usage: null },
    isLoading: false,
  };
  for (const fn of [
    state.create,
    state.verify,
    state.publish,
    state.remove,
    state.update,
    ...Object.values(state.toast),
  ]) {
    fn.mockReset();
  }
});

describe('MailDomainsSettingsPage', () => {
  it('lists the records a pending domain must publish, the ownership record included', () => {
    render(<MailDomainsSettingsPage />);
    const row = screen.getByTestId('mail-domain-acme.nl');
    expect(within(row).getByText(td.statusPending)).toBeInTheDocument();
    expect(within(row).getByText(td.recordsHint)).toBeInTheDocument();
    expect(within(row).getByText('_weldmail-verify.acme.nl')).toBeInTheDocument();
    expect(within(row).getByText('weldmail-verify=tok123')).toBeInTheDocument();
    expect(within(row).getByText(td.purposes.verification)).toBeInTheDocument();
    expect(within(row).getByText(td.recordMissing)).toBeInTheDocument();
    expect(within(row).getByText(td.recordFound)).toBeInTheDocument();
    // Catch-all waits for a verified domain.
    expect(within(row).queryByText(td.catchAll)).not.toBeInTheDocument();
  });

  it('says that own domains are not in a plan for private people, and keeps the ones there', () => {
    state.ownDomains = false;
    render(<MailDomainsSettingsPage />);
    expect(screen.getByText(td.notInPlan)).toBeInTheDocument();
    expect(screen.queryByLabelText(td.addLabel)).not.toBeInTheDocument();
    expect(screen.getByTestId('mail-domain-acme.nl')).toBeInTheDocument();
  });

  it('asks for the ownership record first while it is the only one', () => {
    state.settings = {
      data: {
        accounts: [],
        domains: [
          domain({
            dkimSelector: null,
            dnsRecords: [
              {
                type: 'TXT',
                name: '_weldmail-verify.acme.nl',
                value: 'weldmail-verify=tok123',
                purpose: 'verification',
                verified: false,
              },
            ],
          }),
        ],
        usage: null,
      },
      isLoading: false,
    };
    render(<MailDomainsSettingsPage />);
    const row = screen.getByTestId('mail-domain-acme.nl');
    expect(within(row).getByText(td.ownershipHint)).toBeInTheDocument();
    expect(within(row).queryByText(td.recordsHint)).not.toBeInTheDocument();
    expect(within(row).getByText('weldmail-verify=tok123')).toBeInTheDocument();
  });

  it('checks the DNS again and says when records are still missing', async () => {
    state.verify.mockResolvedValue({ data: domain() });
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.check }));
    await waitFor(() => expect(state.verify).toHaveBeenCalledWith('mdom_1'));
    await waitFor(() => expect(state.toast.info).toHaveBeenCalledWith(td.messages.stillPending));
  });

  it('hides the records of a verified domain until asked and offers catch-all', () => {
    state.settings = {
      data: {
        accounts: [],
        domains: [domain({ dnsStatus: 'verified' })],
        usage: null,
      },
      isLoading: false,
    };
    render(<MailDomainsSettingsPage />);
    const row = screen.getByTestId('mail-domain-acme.nl');
    expect(within(row).getByText(td.statusVerified)).toBeInTheDocument();
    expect(within(row).queryByText('weldmail-verify=tok123')).not.toBeInTheDocument();
    expect(within(row).getAllByText(td.catchAll).length).toBeGreaterThan(0);
    fireEvent.click(within(row).getByRole('button', { name: td.showRecords }));
    expect(within(row).getByText('weldmail-verify=tok123')).toBeInTheDocument();
  });

  it('adds a domain, refusing a name that is not one', async () => {
    state.settings = {
      data: { accounts: [], domains: [], usage: null },
      isLoading: false,
    };
    state.create.mockResolvedValue({ data: domain() });
    render(<MailDomainsSettingsPage />);
    expect(screen.getByText(td.noDomains)).toBeInTheDocument();
    const input = screen.getByLabelText(td.addLabel);

    fireEvent.change(input, { target: { value: 'acme' } });
    fireEvent.click(screen.getByRole('button', { name: td.add }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(td.invalidDomain));
    expect(state.create).not.toHaveBeenCalled();

    // WeldMail's own domains stay with Global.
    fireEvent.change(input, { target: { value: 'acme.weldmail.com' } });
    fireEvent.click(screen.getByRole('button', { name: td.add }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(td.weldmailDomain));
    expect(state.create).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ' Acme.NL ' } });
    fireEvent.click(screen.getByRole('button', { name: td.add }));
    await waitFor(() => expect(state.create).toHaveBeenCalledWith('acme.nl'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(td.messages.added));
  });
});

describe('MailDomainsSettingsPage with a WeldHost zone', () => {
  type DnsRecord = NonNullable<MailDomainRow['dnsRecords']>[number];
  const wh = td.weldHost;
  const mx: DnsRecord = {
    type: 'MX',
    name: 'acme.nl',
    value: 'mx.weldsuite.eu',
    priority: 10,
    purpose: 'mx',
    verified: false,
  };
  const spf: DnsRecord = {
    type: 'TXT',
    name: 'acme.nl',
    value: 'v=spf1 include:spf.weldsuite.eu ~all',
    purpose: 'spf',
    verified: false,
  };
  const dkim: DnsRecord = {
    type: 'TXT',
    name: 'ws1._domainkey.acme.nl',
    value: 'v=DKIM1; k=rsa; p=abc',
    purpose: 'dkim',
    verified: false,
  };
  const inWeldHost = (records: DnsRecord[], overrides: Partial<MailDomainRow> = {}) =>
    domain({ weldHostDomainId: 'dom_1', dnsRecords: records, ...overrides });
  const show = (row: MailDomainRow) => {
    state.settings = { data: { accounts: [], domains: [row], usage: null }, isLoading: false };
    return render(<MailDomainsSettingsPage />);
  };

  it('adds the missing records and says that they are on their way', async () => {
    show(inWeldHost([mx, spf]));
    const row = screen.getByTestId('mail-domain-acme.nl');
    expect(within(row).getByText(wh.hint)).toBeInTheDocument();
    expect(within(row).queryByText(td.recordsHint)).not.toBeInTheDocument();
    state.publish.mockResolvedValue({
      data: inWeldHost([
        { ...mx, zone: { state: 'present' } },
        { ...spf, zone: { state: 'present' } },
      ]),
    });
    fireEvent.click(within(row).getByRole('button', { name: wh.publish }));
    await waitFor(() => expect(state.publish).toHaveBeenCalledWith('mdom_1'));
    await waitFor(() => expect(state.toast.info).toHaveBeenCalledWith(wh.messages.added));
    // The button goes away with the records in place: the focus stays in the row.
    expect(within(row).getByRole('button', { name: td.check })).toHaveFocus();
  });

  it('says when the domain is verified at once, needs attention, or could not be written', async () => {
    show(inWeldHost([mx]));
    const button = screen.getByRole('button', { name: wh.publish });
    state.publish.mockResolvedValueOnce({
      data: inWeldHost([{ ...mx, verified: true, zone: { state: 'present' } }], {
        dnsStatus: 'verified',
      }),
    });
    fireEvent.click(button);
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(td.messages.verified));

    state.publish.mockResolvedValueOnce({
      data: inWeldHost([{ ...mx, zone: { state: 'conflict', found: ['mx.other.example'] } }]),
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(state.toast.warning).toHaveBeenCalledWith(wh.messages.needsAttention),
    );

    state.publish.mockRejectedValueOnce({});
    fireEvent.click(button);
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(wh.messages.failed));
  });

  it('waits without the button once every record is in the zone', () => {
    show(
      inWeldHost([
        { ...mx, verified: true, zone: { state: 'present' } },
        { ...spf, zone: { state: 'present' } },
      ]),
    );
    expect(screen.queryByRole('button', { name: wh.publish })).not.toBeInTheDocument();
    expect(screen.getByText(wh.waiting)).toBeInTheDocument();
    expect(screen.getByText(td.recordFound)).toBeInTheDocument();
    expect(screen.getByText(wh.statusAdded)).toBeInTheDocument();
    expect(screen.queryByTestId('weldhost-notes')).not.toBeInTheDocument();
  });

  it('explains a conflict on MX and SPF, with the way to WeldHost', () => {
    show(
      inWeldHost([
        { ...mx, zone: { state: 'conflict', found: ['10 mx.other.example'] } },
        { ...spf, zone: { state: 'conflict', found: ['v=spf1 include:other.example -all'] } },
        { ...dkim, zone: { state: 'present' } },
      ]),
    );
    const notes = screen.getByTestId('weldhost-notes');
    expect(within(notes).getAllByRole('listitem')).toHaveLength(2);
    expect(within(notes).getByText(/^Mail for this domain goes to 10 mx\.other\.example now/)).toBeInTheDocument();
    expect(
      within(notes).getByText(
        /already has an SPF record: v=spf1 include:other\.example -all\..*also contains include:spf\.weldsuite\.eu,/,
      ),
    ).toBeInTheDocument();
    expect(within(notes).getByRole('link', { name: wh.open })).toHaveAttribute(
      'href',
      '/weldhost/domains/dom_1',
    );
    expect(screen.getAllByText(wh.statusConflict)).toHaveLength(2);
  });

  it('explains records that are held, locked, kept by WeldReach or refused', () => {
    const dmarc: DnsRecord = {
      type: 'TXT',
      name: '_dmarc.acme.nl',
      value: 'v=DMARC1; p=none',
      purpose: 'dmarc',
      verified: false,
    };
    const { unmount } = show(
      inWeldHost([
        { ...mx, zone: { state: 'locked', found: ['10 mx.old.example'], reason: 'Kept.' } },
        { ...spf, zone: { state: 'held', found: ['10 mx.old.example'] } },
        { ...dkim, zone: { state: 'conflict', found: ['v=DKIM1; p=old'] } },
        { ...dmarc, zone: { state: 'failed', message: 'zone is busy' } },
      ]),
    );
    const notes = screen.getByTestId('weldhost-notes');
    expect(within(notes).getByText(/A locked record.*lock: Kept\.$/)).toBeInTheDocument();
    expect(
      within(notes).getByText(/^The SPF record waits while .* goes to 10 mx\.old\.example\./),
    ).toBeInTheDocument();
    expect(
      within(notes).getByText(/in the way at ws1\._domainkey\.acme\.nl: v=DKIM1; p=old\./),
    ).toBeInTheDocument();
    expect(within(notes).getByText(/answered: zone is busy$/)).toBeInTheDocument();
    expect(screen.getByText(wh.statusHeld)).toBeInTheDocument();
    expect(screen.getByText(wh.statusFailed)).toBeInTheDocument();
    unmount();

    // One sentence for everything WeldReach keeps.
    show(
      inWeldHost([
        { ...mx, zone: { state: 'weldreach', found: ['10 mx.reach.example'] } },
        { ...spf, zone: { state: 'weldreach', found: ['v=spf1 mx -all'] } },
      ]),
    );
    expect(within(screen.getByTestId('weldhost-notes')).getAllByRole('listitem')).toHaveLength(1);
    expect(
      screen.getByText(new RegExp(`${td.purposes.mx}, ${td.purposes.spf}`)),
    ).toBeInTheDocument();
  });

  it('leaves a DMARC record of the domain to the DMARC banner', () => {
    show(
      inWeldHost([
        {
          type: 'TXT',
          name: '_dmarc.acme.nl',
          value: 'v=DMARC1; p=none; rua=mailto:r-abc@dmarc.weldsuite.eu',
          purpose: 'dmarc',
          verified: false,
          zone: { state: 'conflict', found: ['v=DMARC1; p=none'] },
          dmarc: {
            state: 'ok',
            found: ['v=DMARC1; p=none'],
            policy: null,
            reportsToWeldSuite: false,
          },
        },
      ]),
    );
    expect(screen.getByText(td.dmarcRecord.notReporting)).toBeInTheDocument();
    expect(screen.queryByTestId('weldhost-notes')).not.toBeInTheDocument();
  });

  it('keeps the manual steps without the DNS permission', () => {
    state.denied = ['weldhost:dns:create'];
    show(inWeldHost([mx]));
    expect(screen.queryByRole('button', { name: wh.publish })).not.toBeInTheDocument();
    expect(screen.getByText(wh.noPermission)).toBeInTheDocument();
    expect(screen.getByText('mx.weldsuite.eu')).toBeInTheDocument();
  });

  it('keeps the manual steps for a domain outside WeldHost', () => {
    show(domain({ weldHostDomainId: null, dnsRecords: [mx] }));
    expect(screen.queryByRole('button', { name: wh.publish })).not.toBeInTheDocument();
    expect(screen.getByText(td.recordsHint)).toBeInTheDocument();
  });
});

describe('MailDomainsSettingsPage DMARC', () => {
  type Dmarc = NonNullable<NonNullable<MailDomainRow['dnsRecords']>[number]['dmarc']>;
  const withDmarcRecord = (dmarc: Dmarc) => {
    state.settings = {
      data: {
        accounts: [],
        domains: [
          domain({
            dnsRecords: [
              {
                type: 'TXT',
                name: '_dmarc.acme.nl',
                value: 'v=DMARC1; p=none; rua=mailto:r-abc@dmarc.weldsuite.eu',
                purpose: 'dmarc',
                verified: false,
                dmarc,
              },
            ],
          }),
        ],
        usage: null,
      },
      isLoading: false,
    };
  };

  it('warns when the domain has more than one DMARC record', () => {
    withDmarcRecord({
      state: 'multiple',
      found: ['v=DMARC1; p=none', 'v=DMARC1; p=reject'],
      policy: null,
      reportsToWeldSuite: false,
    });
    render(<MailDomainsSettingsPage />);
    const row = screen.getByTestId('mail-domain-acme.nl');
    expect(within(row).getByText(td.dmarcRecord.multiple)).toBeInTheDocument();
    expect(within(row).getByText(td.dmarcRecord.neverSecond)).toBeInTheDocument();
  });

  it('flags an unusable record, and a record that lacks the WeldSuite address', () => {
    withDmarcRecord({
      state: 'invalid',
      found: ['junk'],
      policy: null,
      reportsToWeldSuite: false,
    });
    const { unmount } = render(<MailDomainsSettingsPage />);
    expect(screen.getByText(td.dmarcRecord.invalid)).toBeInTheDocument();
    unmount();

    withDmarcRecord({
      state: 'ok',
      found: ['v=DMARC1; p=none'],
      policy: null,
      reportsToWeldSuite: false,
    });
    render(<MailDomainsSettingsPage />);
    expect(screen.getByText(td.dmarcRecord.notReporting)).toBeInTheDocument();
    expect(screen.queryByText(td.dmarcRecord.multiple)).not.toBeInTheDocument();
  });

  it('hides the panel when the feature is unavailable', () => {
    verifiedSettings();
    state.dmarcAvailable = false;
    render(<MailDomainsSettingsPage />);
    expect(screen.queryByTestId('dmarc-panel-acme.nl')).not.toBeInTheDocument();
  });

  it('offers the panel for a verified domain only', () => {
    const { unmount } = render(<MailDomainsSettingsPage />);
    expect(screen.queryByTestId('dmarc-panel-acme.nl')).not.toBeInTheDocument();
    unmount();
    verifiedSettings();
    render(<MailDomainsSettingsPage />);
    expect(screen.getByTestId('dmarc-panel-acme.nl')).toBeInTheDocument();
  });

  it('lists the blockers as sentences, with permille as percent', () => {
    verifiedSettings();
    withSummary(
      summary({
        advice: {
          current: 'none',
          next: 'quarantine',
          ready: false,
          suggestedRecord: null,
          blockers: [
            { code: 'passRate', permille: 912, need: 980 },
            { code: 'tooFewDays', have: 5, need: 14 },
            {
              code: 'failingSource',
              key: 'name:crm.example',
              name: 'crm.example',
              sharePermille: 250,
              passPermille: 100,
            },
          ],
        },
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(
      screen.getByText('Only 91.2% of the mail passes DMARC; at least 98.0% is needed.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The reports cover 5 of the 14 days that are needed.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/crm\.example sends 25\.0% of the mail but only 10\.0%/),
    ).toBeInTheDocument();
    expect(screen.getByText(td.dmarc.spfNote)).toBeInTheDocument();
  });

  it('shows the suggested record when ready, and the empty state without reports', () => {
    verifiedSettings();
    const record = 'v=DMARC1; p=quarantine; rua=mailto:r-abc@dmarc.weldsuite.eu';
    withSummary(
      summary({
        advice: {
          current: 'none',
          next: 'quarantine',
          ready: true,
          suggestedRecord: record,
          blockers: [],
        },
      }),
    );
    const { unmount } = render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(screen.getByText('Ready to move to quarantine')).toBeInTheDocument();
    expect(screen.getByText(record)).toBeInTheDocument();
    unmount();

    withSummary(
      summary({
        totals: {
          ...summary().totals,
          reports: 0,
          messages: 0,
          passed: 0,
          lastReportAt: null,
        },
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(screen.getByText(td.dmarc.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(/r-abc@dmarc\.weldsuite\.eu/)).toBeInTheDocument();
  });

  it('shows the policy without opening the panel, and where the domain is on the way', () => {
    const policy = (p: string, overrides = {}) => ({
      state: 'ok' as const,
      found: [`v=DMARC1; p=${p}`],
      reportsToWeldSuite: true,
      policy: {
        p,
        sp: null,
        np: null,
        pct: null,
        testing: false,
        adkim: 'r' as const,
        aspf: 'r' as const,
        rua: [],
        ruf: [],
        ...overrides,
      },
    });
    const { steps, stepName, doneTitle } = td.dmarc.advice;
    const showing = (check: ReturnType<typeof policy>) => {
      state.settings = {
        data: {
          accounts: [],
          domains: [
            domain({
              dnsStatus: 'verified',
              dnsRecords: [
                {
                  type: 'TXT',
                  name: '_dmarc.acme.nl',
                  value: `v=DMARC1; p=${check.policy.p}`,
                  purpose: 'dmarc',
                  verified: true,
                  dmarc: check,
                },
              ],
            }),
          ],
          usage: null,
        },
        isLoading: false,
      };
      withSummary(
        summary({
          record: { ...check, suggested: null },
          advice: {
            current: check.policy.p,
            next: null,
            ready: false,
            suggestedRecord: null,
            blockers: [],
          },
        }),
      );
      return render(<MailDomainsSettingsPage />);
    };

    // The badge is part of the button, so its name tells the policy too.
    const panelButton = () =>
      screen.getByRole('button', {
        name: (name) => name.startsWith(td.dmarc.title) && name.endsWith(steps.reject.badge),
      });

    const { unmount } = showing(policy('reject'));
    expect(screen.queryByRole('listitem', { current: 'step' })).not.toBeInTheDocument();
    fireEvent.click(panelButton());
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
      stepName.replace('{number}', '3').replace('{name}', steps.reject.name),
    );
    expect(screen.getByText(doneTitle)).toBeInTheDocument();
    unmount();

    // A policy still in test mode is not enforced, so the way isn't done.
    showing(policy('reject', { testing: true }));
    fireEvent.click(panelButton());
    expect(screen.queryByText(doneTitle)).not.toBeInTheDocument();
  });

  it('says where to change the record, with the way to WeldHost', () => {
    state.settings = {
      data: {
        accounts: [],
        domains: [domain({ dnsStatus: 'verified', weldHostDomainId: 'dom_1' })],
        usage: null,
      },
      isLoading: false,
    };
    withSummary(
      summary({
        advice: {
          current: 'none',
          next: 'quarantine',
          ready: true,
          suggestedRecord: 'v=DMARC1; p=quarantine',
          blockers: [],
        },
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(screen.getByText(/_dmarc\.acme\.nl/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: td.weldHost.open })).toHaveAttribute(
      'href',
      '/weldhost/domains/dom_1',
    );
  });

  it('names every other blocker', () => {
    verifiedSettings();
    withSummary(
      summary({
        advice: {
          current: 'quarantine',
          next: 'reject',
          ready: false,
          suggestedRecord: null,
          blockers: [
            { code: 'recordProblem', state: 'multiple' },
            { code: 'noReports' },
            { code: 'tooFewReporters', have: 1, need: 2 },
            { code: 'weldsuiteFailing', permille: 950, need: 995 },
            { code: 'tooSoon', days: 12, need: 30 },
          ],
        },
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(
      screen.getByText('Your DMARC record is present more than once. Fix that first.'),
    ).toBeInTheDocument();
    expect(screen.getByText(td.dmarc.advice.blockers.noReports)).toBeInTheDocument();
    expect(
      screen.getByText('Reports came from 1 receivers; at least 2 are needed.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Only 95.0% of the mail sent through WeldSuite passes DMARC; at least 99.5% is needed.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Wait a little longer: 12 of the 30 days that are needed have passed.'),
    ).toBeInTheDocument();
  });

  it('lists the failing mail and the reporting receivers', () => {
    verifiedSettings();
    withSummary(
      summary({
        failures: [
          {
            sourceKey: 'ip:203.0.113.9',
            sourceName: '203.0.113.9',
            headerFrom: 'news.acme.nl',
            dkimAligned: false,
            spfAligned: false,
            dkimDomains: ['spoof.example'],
            spfDomain: 'bounce.spoof.example',
            messages: 3,
          },
        ],
        reporters: [{ domain: 'google.com', org: 'google.com', reports: 4, messages: 200 }],
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    expect(screen.getByText(td.dmarc.failures.title)).toBeInTheDocument();
    expect(screen.getByText('news.acme.nl')).toBeInTheDocument();
    expect(screen.getByText('DKIM: spoof.example')).toBeInTheDocument();
    expect(screen.getByText('SPF: bounce.spoof.example')).toBeInTheDocument();
    expect(screen.getByText(td.dmarc.reporters.title)).toBeInTheDocument();
    expect(screen.getAllByText('google.com').length).toBeGreaterThan(0);
  });

  it('copies the suggested record', async () => {
    verifiedSettings();
    const record = 'v=DMARC1; p=reject';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    withSummary(
      summary({
        advice: {
          current: 'quarantine',
          next: 'reject',
          ready: true,
          suggestedRecord: record,
          blockers: [],
        },
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    fireEvent.click(screen.getByRole('button', { name: td.copy }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(record));
    expect(state.toast.success).toHaveBeenCalled();
  });

  it('clears a not-mine mark, and says when a mark fails', async () => {
    verifiedSettings();
    const source = {
      key: 'name:crm.example',
      kind: 'name' as const,
      name: 'crm.example',
      ips: ['203.0.113.9'],
      messages: 50,
      passed: 5,
      dkimAligned: 5,
      spfAligned: 0,
      mark: 'not_mine' as const,
    };
    withSummary(summary({ sources: [source] }));
    state.mark.mockResolvedValueOnce({ data: { key: source.key, mark: null } });
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.sources.notMine }));
    await waitFor(() =>
      expect(state.mark).toHaveBeenCalledWith({ key: source.key, mark: null }),
    );
    await waitFor(() =>
      expect(state.toast.success).toHaveBeenCalledWith(td.dmarc.sources.markCleared),
    );

    state.mark.mockRejectedValueOnce(new Error('403'));
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.sources.mine }));
    await waitFor(() =>
      expect(state.toast.error).toHaveBeenCalledWith(td.dmarc.sources.markFailed),
    );
  });

  it('marks a source as mine', async () => {
    verifiedSettings();
    state.mark.mockResolvedValue({
      data: { key: 'name:crm.example', mark: 'mine' },
    });
    withSummary(
      summary({
        sources: [
          {
            key: 'name:crm.example',
            kind: 'name',
            name: 'crm.example',
            ips: ['203.0.113.9'],
            messages: 50,
            passed: 5,
            dkimAligned: 5,
            spfAligned: 0,
            mark: null,
          },
        ],
      }),
    );
    render(<MailDomainsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.title }));
    fireEvent.click(screen.getByRole('button', { name: td.dmarc.sources.mine }));
    await waitFor(() =>
      expect(state.mark).toHaveBeenCalledWith({
        key: 'name:crm.example',
        mark: 'mine',
      }),
    );
  });
});
