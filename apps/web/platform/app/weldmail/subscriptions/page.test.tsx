import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MailSubscription } from '@weldsuite/app-api-client';

const state = vi.hoisted(() => ({
  accounts: { data: undefined as { data: Array<{ id: string; email: string; isDefault: boolean }> } | undefined, isLoading: false },
  subscriptions: { data: undefined as { data: unknown[] } | undefined, isLoading: false },
  subscriptionsAccountId: undefined as string | undefined,
  scan: vi.fn(),
  scanPending: false,
  unsubscribe: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
  open: vi.fn(),
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailAccounts: () => state.accounts,
  useMailSubscriptions: (accountId?: string) => {
    state.subscriptionsAccountId = accountId;
    return state.subscriptions;
  },
  useScanMailSubscriptions: () => ({ mutateAsync: state.scan, isPending: state.scanPending }),
  useUnsubscribeMailSubscription: () => ({ mutateAsync: state.unsubscribe, isPending: false, variables: undefined }),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const actual = await vi.importActual<typeof import('@weldsuite/i18n/provider')>('@weldsuite/i18n/provider');
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { plural } = await import('@weldsuite/i18n/plural');
  return {
    ...actual,
    useI18n: () => ({ t: en, language: 'en', plural: (count: number, forms: Parameters<typeof plural>[1]) => plural(count, forms, 'en') }),
  };
});

vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('sonner', () => ({ toast: state.toast }));

import SubscriptionsPage from './page';

function sub(overrides: Partial<MailSubscription> = {}): MailSubscription {
  return {
    id: 'msub_1',
    accountId: 'macc_1',
    senderEmail: 'news@shop.example',
    senderName: 'Shop',
    senderDomain: 'shop.example',
    listId: null,
    unsubscribeUrl: 'https://shop.example/u/1',
    unsubscribeMailto: null,
    oneClick: true,
    messageCount: 3,
    lastSubject: 'Weekly deals',
    firstReceivedAt: '2026-11-01T00:00:00.000Z',
    lastReceivedAt: '2026-11-20T00:00:00.000Z',
    status: 'active',
    unsubscribeMethod: null,
    unsubscribedAt: null,
    unsubscribedBy: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

const SUBSCRIPTIONS = [
  sub(),
  sub({ id: 'msub_2', senderName: null, senderEmail: 'digest@news.example', lastSubject: 'Morning digest', messageCount: 1 }),
  sub({ id: 'msub_3', senderName: 'Git host', senderEmail: 'noreply@git.example', unsubscribeUrl: null, oneClick: false, lastSubject: 'Your monthly digest' }),
  sub({
    id: 'msub_4',
    senderName: 'Old shop',
    senderEmail: 'deals@old.example',
    status: 'unsubscribed',
    unsubscribedAt: '2026-11-25T00:00:00.000Z',
  }),
  sub({
    id: 'msub_5',
    senderName: 'Pushy shop',
    senderEmail: 'promo@pushy.example',
    status: 'unsubscribed',
    unsubscribedAt: '2026-11-10T00:00:00.000Z',
  }),
];

function withAccounts(...emails: string[]) {
  state.accounts = {
    data: { data: emails.map((email, i) => ({ id: `macc_${i + 1}`, email, isDefault: i === 0 })) },
    isLoading: false,
  };
}

function withSubscriptions(rows: MailSubscription[]) {
  state.subscriptions = { data: { data: rows }, isLoading: false };
}

const rows = () => screen.queryAllByTestId('subscription-row');

/** The search field. The list renders one for phones and one for desktop, on the same state. */
const searchField = () => screen.getAllByRole('textbox', { name: 'Search senders' })[0];

/** The count beside a group's header ("Subscribed 3"). */
function groupCount(label: string): string | undefined {
  const header = screen.getAllByText(label).find((el) => /^\d+$/.test(el.nextElementSibling?.textContent ?? ''));
  return header?.nextElementSibling?.textContent ?? undefined;
}

beforeEach(() => {
  withAccounts('me@example.com');
  withSubscriptions(SUBSCRIPTIONS);
  state.subscriptionsAccountId = undefined;
  state.scanPending = false;
  state.scan.mockReset();
  state.unsubscribe.mockReset();
  state.toast.success.mockReset();
  state.toast.info.mockReset();
  state.toast.error.mockReset();
  state.open.mockReset();
  vi.stubGlobal('open', state.open);
});

describe('SubscriptionsPage', () => {
  it('shows the screen skeleton while the mailboxes load', () => {
    state.accounts = { data: undefined, isLoading: true };
    const { container } = render(<SubscriptionsPage />);
    expect(container.querySelector('[data-slot="screen-skeleton"]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan mailbox' })).not.toBeInTheDocument();
  });

  it('asks to connect a mailbox when there is none', () => {
    state.accounts = { data: { data: [] }, isLoading: false };
    render(<SubscriptionsPage />);
    expect(screen.getByText('Connect an email account to manage subscriptions.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan mailbox' })).not.toBeInTheDocument();
  });

  it('lists the senders of the default mailbox, the subscribed ones above the unsubscribed', () => {
    render(<SubscriptionsPage />);

    expect(state.subscriptionsAccountId).toBe('macc_1');
    expect(groupCount('Subscribed')).toBe('3');
    expect(groupCount('Unsubscribed')).toBe('2');

    const [shop, digest, gitHost, oldShop, pushyShop] = rows();
    expect(within(shop).getByText('Shop')).toBeInTheDocument();
    expect(within(shop).getByText('news@shop.example')).toBeInTheDocument();
    expect(within(shop).getByText('Weekly deals')).toBeInTheDocument();
    expect(within(shop).getByRole('button', { name: 'Unsubscribe' })).toBeInTheDocument();
    // A sender without a name shows its address as the name.
    expect(within(digest).getByText('digest@news.example')).toBeInTheDocument();
    expect(within(digest).getByText('1 email · Last email', { exact: false })).toBeInTheDocument();
    expect(within(gitHost).getByText('No unsubscribe option')).toBeInTheDocument();
    expect(within(oldShop).getByText('Old shop')).toBeInTheDocument();
    expect(within(pushyShop).getByText('Pushy shop')).toBeInTheDocument();

    expect(screen.getAllByRole('button', { name: 'Unsubscribe' })).toHaveLength(2);
    // One mailbox: no mailbox picker.
    expect(screen.queryByRole('combobox', { name: 'Mailbox' })).not.toBeInTheDocument();
  });

  it('offers a mailbox picker when there are several mailboxes', () => {
    withAccounts('me@example.com', 'team@example.com');
    render(<SubscriptionsPage />);
    expect(screen.getByRole('combobox', { name: 'Mailbox' })).toHaveTextContent('me@example.com');
  });

  it('searches senders by name, address and subject', () => {
    render(<SubscriptionsPage />);

    fireEvent.change(searchField(), { target: { value: 'MORNING' } });
    expect(screen.getByText('digest@news.example')).toBeInTheDocument();
    expect(screen.queryByText('Shop')).not.toBeInTheDocument();

    fireEvent.change(searchField(), { target: { value: 'git.example' } });
    expect(screen.getByText('Git host')).toBeInTheDocument();
    expect(rows()).toHaveLength(1);

    fireEvent.change(searchField(), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No senders found')).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
    // A search with no results offers no scan: only the toolbar's button is there.
    expect(screen.getAllByRole('button', { name: 'Scan mailbox' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(rows()).toHaveLength(5);
  });

  it('filters the list on Status', async () => {
    render(<SubscriptionsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Status' }));
    // Status has one condition, so its values open at once.
    fireEvent.click(await screen.findByRole('button', { name: 'Unsubscribed' }));

    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByText('Old shop')).toBeInTheDocument();
    expect(screen.queryByText('Shop')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument();
  });

  it('marks senders that kept sending after an unsubscribe', () => {
    render(<SubscriptionsPage />);
    const [, , , oldShop, pushyShop] = rows();

    expect(within(oldShop).getByText('Unsubscribed')).toBeInTheDocument();
    expect(within(pushyShop).getByText('Still sending')).toBeInTheDocument();
    expect(within(oldShop).queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument();
    expect(within(pushyShop).queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument();
  });

  it('shows no list while the subscriptions load', () => {
    state.subscriptions = { data: undefined, isLoading: true };
    const { container } = render(<SubscriptionsPage />);
    expect(container.querySelector('[data-slot="screen-skeleton"]')).toBeInTheDocument();
    expect(screen.queryByText('No subscriptions found')).not.toBeInTheDocument();
  });

  it('scans the mailbox from the empty state and reports what it found', async () => {
    withSubscriptions([]);
    state.scan.mockResolvedValue({ data: { scanned: 120, subscriptions: 4 } });
    render(<SubscriptionsPage />);

    expect(screen.getByText('No subscriptions found')).toBeInTheDocument();
    const scanButtons = screen.getAllByRole('button', { name: 'Scan mailbox' });
    expect(scanButtons).toHaveLength(2);
    fireEvent.click(scanButtons[1]);

    await waitFor(() => expect(state.scan).toHaveBeenCalledWith('macc_1'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('Found 4 subscriptions in 120 emails'));
  });

  it('reports a failed scan', async () => {
    state.scan.mockRejectedValue(new Error('boom'));
    render(<SubscriptionsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan mailbox' }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('Could not scan this mailbox'));
  });

  it('does not start a second scan while one runs', () => {
    state.scanPending = true;
    render(<SubscriptionsPage />);
    expect(screen.getByRole('button', { name: 'Scanning…' })).toBeDisabled();
  });

  it('confirms, then unsubscribes from a sender', async () => {
    state.unsubscribe.mockResolvedValue({
      data: { subscription: sub({ status: 'unsubscribed' }), method: 'one_click', url: null },
    });
    render(<SubscriptionsPage />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Unsubscribe' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Unsubscribe from Shop?')).toBeInTheDocument();
    expect(state.unsubscribe).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }));
    await waitFor(() => expect(state.unsubscribe).toHaveBeenCalledWith('msub_1'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('Unsubscribed from Shop'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens the page of a link-only sender and reports a failure', async () => {
    withSubscriptions([sub({ oneClick: false })]);
    state.unsubscribe.mockRejectedValue(new Error('boom'));
    render(<SubscriptionsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }));

    expect(state.open).toHaveBeenCalledWith('https://shop.example/u/1', '_blank', 'noopener,noreferrer');
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('Could not unsubscribe from Shop'));
  });

  it('closes the confirmation on cancel without unsubscribing', async () => {
    render(<SubscriptionsPage />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Unsubscribe' })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(state.unsubscribe).not.toHaveBeenCalled();
  });
});
