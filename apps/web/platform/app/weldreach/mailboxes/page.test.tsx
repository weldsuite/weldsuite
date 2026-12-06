import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ApiError } from '@weldsuite/api-client';
import type { ReachDomain, ReachMailbox } from '@weldsuite/app-api-client/schemas/reach';

const api = vi.hoisted(() => ({
  reach: {
    listDomains: vi.fn(),
    listMailboxes: vi.fn(),
    disconnectDomain: vi.fn(),
    deleteMailbox: vi.fn(),
  },
}));
const permissions = vi.hoisted(() => ({ can: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: permissions.can, isOwner: false }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import ReachMailboxesPage from './page';

const NOW = new Date('2026-10-12T10:00:00.000Z');

function domain(overrides: Partial<ReachDomain> = {}): ReachDomain {
  return {
    id: 'rdm_1',
    hostDomainId: 'dom_1',
    name: 'getacme.com',
    status: 'active',
    dnsStatus: { spf: true, dkim: true, dmarc: false, mx: true, checkedAt: NOW.toISOString() },
    dmarcPolicy: null,
    connectedAt: '2026-10-01T00:00:00.000Z',
    lastError: null,
    mailboxCount: 2,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

function mailbox(overrides: Partial<ReachMailbox> = {}): ReachMailbox {
  return {
    id: 'rmb_1',
    domainId: 'rdm_1',
    domainName: 'getacme.com',
    email: 'anna@getacme.com',
    firstName: 'Anna',
    lastName: 'de Vries',
    signature: null,
    type: 'shared',
    status: 'active',
    warmupDay: 14,
    warmupStatus: 'maintaining',
    warmupInboxRate: 0.94,
    warmupSent7d: 70,
    warmupSpamRescues7d: 1,
    warmupBlocker: null,
    dailyCap: 30,
    rampCurrent: 20,
    sentToday: 12,
    lastSentAt: null,
    pausedReason: null,
    lastError: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

function list<T>(data: T[]) {
  return { data, pagination: { totalCount: data.length, hasMore: false, cursor: null } };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <ReachMailboxesPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  for (const fn of Object.values(api.reach)) fn.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  permissions.can.mockReset();
  permissions.can.mockReturnValue(true);
  api.reach.listDomains.mockResolvedValue(list([domain()]));
  api.reach.listMailboxes.mockResolvedValue(
    list([
      mailbox(),
      mailbox({
        id: 'rmb_2',
        email: 'ben@getacme.com',
        firstName: 'Ben',
        status: 'warming',
        warmupDay: 6,
        warmupStatus: 'warming',
        warmupInboxRate: 0.92,
        warmupSent7d: 24,
        warmupSpamRescues7d: 2,
        warmupBlocker: 'too_early',
        sentToday: 0,
        rampCurrent: 10,
      }),
    ]),
  );
});

afterEach(cleanup);

describe('Mailboxes & domains page', () => {
  it('lists domains with their DNS checks and mailboxes with warmup progress and today\'s sends', async () => {
    renderPage();

    expect(await screen.findByText('getacme.com', { selector: 'p' })).toBeInTheDocument();
    // SPF, DKIM, MX pass; DMARC does not: each states it in words for screen readers.
    expect(screen.getByText('SPF is in place')).toBeInTheDocument();
    expect(screen.getByText('DMARC is missing or wrong')).toBeInTheDocument();

    expect(await screen.findByText('anna@getacme.com')).toBeInTheDocument();
    expect(screen.getByText('Day 6 of 14')).toBeInTheDocument();
    expect(screen.getByText('12 of 20')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Warming up')).toBeInTheDocument();
  });

  it('shows warmup figures per mailbox: day, inbox placement, emails sent and spam rescues', async () => {
    renderPage();

    const warming = (await screen.findByText('ben@getacme.com')).closest('tr');
    expect(warming).not.toBeNull();
    const row = within(warming as HTMLElement);
    expect(row.getByText('Day 6 of 14')).toBeInTheDocument();
    expect(row.getByText('Inbox placement').nextElementSibling).toHaveTextContent('92%');
    expect(row.getByText('Warmup sent, 7 days').nextElementSibling).toHaveTextContent('24');
    expect(row.getByText('Spam rescues, 7 days').nextElementSibling).toHaveTextContent('2');
    expect(row.getByText('Warmup takes at least 14 days before a mailbox can send campaigns.')).toBeInTheDocument();
  });

  it('keeps showing inbox placement for a ready mailbox, because warmup runs alongside campaigns', async () => {
    renderPage();

    const ready = (await screen.findByText('anna@getacme.com')).closest('tr');
    const row = within(ready as HTMLElement);
    expect(row.getByText('Keeping warm')).toBeInTheDocument();
    expect(row.getByText('Inbox placement').nextElementSibling).toHaveTextContent('94%');
    expect(row.queryByText(/Day d+ of 14/)).not.toBeInTheDocument();
    expect(row.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('describes what a new mailbox needs without naming the mail provider', async () => {
    renderPage();

    expect(
      await screen.findByText(
        /A new mailbox warms up for at least 14 days and needs 85% inbox placement before it sends campaigns./,
      ),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/mailpool/i);
  });

  it.each([
    ['pool_too_small', 'Waiting for more mailboxes: warmup starts when your mailboxes span at least 3 domains.'],
    ['too_early', 'Warmup takes at least 14 days before a mailbox can send campaigns.'],
    ['not_enough_data', 'Not enough warmup emails yet to measure inbox placement.'],
    ['low_inbox_rate', 'Inbox placement is below 85%. The mailbox joins campaigns once it recovers.'],
    ['login_error', "We couldn't sign in to this mailbox, so its warmup is on hold."],
  ] as const)('explains the %s blocker of a warming mailbox', async (blocker, sentence) => {
    api.reach.listMailboxes.mockResolvedValue(
      list([mailbox({ status: 'warming', warmupDay: 3, warmupStatus: 'warming', warmupInboxRate: null, warmupBlocker: blocker })]),
    );
    renderPage();

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it('shows a dash for inbox placement while there is not enough data, and says the mailbox waits for the pool', async () => {
    api.reach.listMailboxes.mockResolvedValue(
      list([
        mailbox({
          status: 'warming',
          warmupDay: 0,
          warmupStatus: 'waiting',
          warmupInboxRate: null,
          warmupSent7d: 0,
          warmupSpamRescues7d: 0,
          warmupBlocker: 'pool_too_small',
        }),
      ]),
    );
    renderPage();

    const waiting = (await screen.findByText('anna@getacme.com')).closest('tr');
    const row = within(waiting as HTMLElement);
    expect(row.getByText('Waiting to start')).toBeInTheDocument();
    expect(row.getByText('Day 0 of 14')).toBeInTheDocument();
    expect(row.getByText('Inbox placement').nextElementSibling).toHaveTextContent('—');
  });

  it('shows no warmup figures for a mailbox that is being deleted', async () => {
    api.reach.listMailboxes.mockResolvedValue(
      list([mailbox({ status: 'deleting', warmupStatus: 'removed', warmupInboxRate: null, warmupSent7d: 0, warmupSpamRescues7d: 0 })]),
    );
    renderPage();

    const deleting = (await screen.findByText('anna@getacme.com')).closest('tr');
    expect(within(deleting as HTMLElement).queryByText('Inbox placement')).not.toBeInTheDocument();
  });

  it('says that no mailbox provider is available when there are no mailboxes', async () => {
    api.reach.listDomains.mockResolvedValue(list([]));
    api.reach.listMailboxes.mockResolvedValue(list([]));
    renderPage();

    expect(await screen.findByText('No domains connected yet.')).toBeInTheDocument();
    expect(await screen.findByText('No mailboxes yet.')).toBeInTheDocument();
    expect(screen.getByText('No mailbox provider is available, so mailboxes cannot be created.')).toBeInTheDocument();
  });

  it('offers a retry when loading fails', async () => {
    api.reach.listMailboxes.mockRejectedValue(new ApiError('boom', 500, { error: { code: 'INTERNAL' } }));
    renderPage();

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('hides delete and disconnect from someone who can only read', async () => {
    permissions.can.mockImplementation((key: string) => key.endsWith(':read'));
    renderPage();

    await screen.findByText('anna@getacme.com');
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });

  it('offers no way to create, connect, edit, pause or resume', async () => {
    renderPage();

    await screen.findByText('anna@getacme.com');
    for (const name of ['New mailbox', 'Connect domain', 'Edit', 'Pause', 'Resume', 'Check DNS again']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('deletes a mailbox only after confirming that billing stops', async () => {
    api.reach.deleteMailbox.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('anna@getacme.com');
    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0]);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete anna@getacme.com?')).toBeInTheDocument();
    expect(within(dialog).getByText(/billing for it stops/)).toBeInTheDocument();
    expect(api.reach.deleteMailbox).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Delete mailbox' }));
    await waitFor(() => expect(api.reach.deleteMailbox).toHaveBeenCalledWith('rmb_1'));
  });

  it('does not let a domain with mailboxes be disconnected', async () => {
    renderPage();

    await screen.findByText('getacme.com', { selector: 'p' });
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeDisabled();
  });

  it('explains a 409 DOMAIN_HAS_MAILBOXES from the server', async () => {
    api.reach.listDomains.mockResolvedValue(list([domain({ mailboxCount: 0 })]));
    api.reach.disconnectDomain.mockRejectedValue(
      new ApiError('conflict', 409, { error: { code: 'DOMAIN_HAS_MAILBOXES', message: 'conflict' } }),
    );
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('getacme.com', { selector: 'p' });
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'This domain still has mailboxes. Delete them first, then disconnect the domain.',
      ),
    );
  });
});
