/**
 * Settings → Apps → WeldDesk → Email: the connected addresses as a framed
 * table that keeps its header when empty, the search and domain filter, the
 * Disconnect row action and the connect dialog.
 */

import { Children, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { ActiveFilter, FilterConfig } from '@/components/entity-list';

const api = vi.hoisted(() => ({
  get: vi.fn<(path: string) => Promise<{ data: unknown[] }>>(),
  post: vi.fn<(path: string, body: unknown) => Promise<unknown>>(),
  delete: vi.fn<(path: string) => Promise<unknown>>(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (path: string) => path }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(api) }),
}));
vi.mock('@/app/settings/apps/welddesk/skeletons', () => ({
  DeskEmailSkeleton: () => <div data-testid="email-skeleton" />,
}));
// The pills have their own tests; a stub applies each domain option as a filter.
vi.mock('@/components/entity-list', () => ({
  FilterPills: ({
    filterConfigs,
    onFiltersChange,
  }: {
    filterConfigs: FilterConfig[];
    onFiltersChange: (filters: ActiveFilter[]) => void;
  }) => (
    <div>
      {(filterConfigs[0]?.options ?? []).map((option) => (
        <span key={option.value}>
          <button
            type="button"
            onClick={() => onFiltersChange([{ id: 'f1', field: 'domain', operator: 'is', value: option.value }])}
          >
            domain is {option.value}
          </button>
          <button
            type="button"
            onClick={() => onFiltersChange([{ id: 'f1', field: 'domain', operator: 'is_not', value: option.value }])}
          >
            domain is not {option.value}
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() =>
          onFiltersChange([
            { id: 'f2', field: 'other', operator: 'is', value: 'x' },
            { id: 'f3', field: 'domain', operator: 'is', value: '' },
          ])
        }
      >
        unrelated filters
      </button>
    </div>
  ),
}));
// Native selects stand in for the Radix ones, which need a real layout.
function plainText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      return isValidElement<{ children?: ReactNode }>(child) ? plainText(child.props.children) : '';
    })
    .join('');
}
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ value, onValueChange, children }: { value?: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select aria-label="domain" value={value ?? ''} onChange={(event) => onValueChange(event.target.value)}>
      <option value="">-</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{plainText(children)}</option>,
}));

import { EmailSettingsClient } from './email-settings-client';

const ei = en.helpdesk.integrationSettings;
const ROW_MENU = 'Open row actions';

interface Fixtures {
  addresses: unknown[];
  domains: unknown[];
  accounts: unknown[];
}

let fixtures: Fixtures;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <EmailSettingsClient />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  fixtures = {
    addresses: [
      { id: 'ea_1', email: 'support@acme.test', accountId: 'acc_1', isActive: true, createdAt: '2026-03-04T10:00:00.000Z' },
      { id: 'ea_2', email: 'help@other.test', accountId: 'acc_gone', isActive: true, createdAt: '2026-04-05T10:00:00.000Z' },
      { id: 'ea_3', email: 'old@acme.test', accountId: 'acc_1', isActive: false, createdAt: '2026-01-01T10:00:00.000Z' },
    ],
    domains: [{ id: 'dom_1', domainName: 'acme.test', dnsStatus: 'verified', isActive: true }],
    accounts: [
      { id: 'acc_1', name: 'support', email: 'support@acme.test', displayName: 'Support inbox', provider: 'imap', status: 'active', isLinkedToHelpdesk: true },
      { id: 'acc_2', name: 'sales', email: 'sales@acme.test', displayName: null, provider: 'imap', status: 'active', isLinkedToHelpdesk: false },
    ],
  };
  api.get.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith('/addresses')) return { data: fixtures.addresses };
    if (path.endsWith('/domains')) return { data: fixtures.domains };
    return { data: fixtures.accounts };
  });
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.delete.mockReset().mockResolvedValue({ data: {} });
});

afterEach(() => cleanup());

describe('the address list', () => {
  it('shows a skeleton while the addresses load', () => {
    api.get.mockImplementation(() => new Promise(() => undefined));
    renderPage();
    expect(screen.getByTestId('email-skeleton')).toBeInTheDocument();
  });

  it('keeps the table with its headers and one muted line when nothing is connected', async () => {
    fixtures.addresses = [];
    renderPage();
    expect(await screen.findByText(ei.emailNoAddresses)).toBeInTheDocument();
    expect(screen.getByText(ei.emailColAddress)).toBeInTheDocument();
    expect(screen.getByText(ei.emailColAccount)).toBeInTheDocument();
    expect(screen.getByText(ei.emailColConnected)).toBeInTheDocument();
    expect(screen.getByTestId('desk-email-connect')).toBeInTheDocument();
  });

  it('lists the active addresses with their mail account and connected date', async () => {
    renderPage();
    expect(await screen.findByText('support@acme.test')).toBeInTheDocument();
    expect(screen.getByText('help@other.test')).toBeInTheDocument();
    expect(screen.queryByText('old@acme.test')).not.toBeInTheDocument();
    expect(screen.getByText('Support inbox')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Mar 4, 2026')).toBeInTheDocument();
  });

  it('searches by address or mail account, and says when nothing matches', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('support@acme.test');
    const search = screen.getByRole('textbox', { name: ei.emailSearchPlaceholder });
    await user.type(search, 'OTHER');
    expect(screen.queryByText('support@acme.test')).not.toBeInTheDocument();
    expect(screen.getByText('help@other.test')).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'support inbox');
    expect(screen.getByText('support@acme.test')).toBeInTheDocument();
    expect(screen.queryByText('help@other.test')).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText(ei.emailNoResults)).toBeInTheDocument();
    expect(screen.getByText(ei.emailColAddress)).toBeInTheDocument();
  });

  it('filters by domain, with is and is not, and ignores other fields and empty values', async () => {
    renderPage();
    await screen.findByText('support@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'domain is other.test' }));
    expect(screen.queryByText('support@acme.test')).not.toBeInTheDocument();
    expect(screen.getByText('help@other.test')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'domain is not other.test' }));
    expect(screen.getByText('support@acme.test')).toBeInTheDocument();
    expect(screen.queryByText('help@other.test')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'unrelated filters' }));
    expect(screen.getByText('support@acme.test')).toBeInTheDocument();
    expect(screen.getByText('help@other.test')).toBeInTheDocument();
  });
});

describe('disconnecting an address', () => {
  it('disconnects from the row menu and says so', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('support@acme.test');
    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: ei.emailDisconnect }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/helpdesk-email/addresses/ea_1'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ei.emailDisconnected));
  });

  it('says so when disconnecting fails', async () => {
    api.delete.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('support@acme.test');
    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: ei.emailDisconnect }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ei.failedToDisconnectEmail));
  });
});

describe('the connect dialog', () => {
  const openDialog = async () => {
    renderPage();
    await screen.findByText('support@acme.test');
    fireEvent.click(screen.getByTestId('desk-email-connect'));
    return within(await screen.findByRole('dialog'));
  };

  it('connects an existing mail account that is not linked yet', async () => {
    const dialog = await openDialog();
    expect(await dialog.findByText('sales@acme.test')).toBeInTheDocument();
    expect(dialog.queryByText('support@acme.test')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: ei.emailConnectButton }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/helpdesk-email/addresses', { email: 'sales@acme.test' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ei.emailConnected));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('connects a new address on a verified domain, cleaning what is typed', async () => {
    const dialog = await openDialog();
    const connect = await dialog.findByRole('button', { name: ei.emailConnectAddress });
    expect(connect).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(ei.emailNewAddress), { target: { value: 'Info Desk!' } });
    expect(dialog.getByLabelText(ei.emailNewAddress)).toHaveValue('infodesk');
    fireEvent.change(dialog.getByLabelText('domain'), { target: { value: 'acme.test' } });
    expect(dialog.getByText('infodesk@acme.test')).toBeInTheDocument();
    fireEvent.click(connect);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/helpdesk-email/addresses', { email: 'infodesk@acme.test' }));
  });

  it('shows the error when connecting is refused', async () => {
    api.post.mockRejectedValueOnce(new Error('Address already in use'));
    const dialog = await openDialog();
    fireEvent.click(await dialog.findByRole('button', { name: ei.emailConnectButton }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Address already in use'));
  });

  it('says there is nothing to connect when there is no mail account and no verified domain', async () => {
    fixtures.domains = [];
    fixtures.accounts = [];
    const dialog = await openDialog();
    expect(await dialog.findByText(new RegExp(ei.emailNoVerifiedDomains))).toBeInTheDocument();
  });
});
