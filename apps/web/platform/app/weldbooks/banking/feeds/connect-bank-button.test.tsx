import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/weldbooks-client', () => ({ weldbooksApi: api, setWeldbooksEntityId: vi.fn() }));
const permissions = vi.hoisted(() => ({ allowed: new Set<string>() }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => permissions.allowed.has(permission) }),
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatDate: (value: string) => value,
    formatDateTime: (value: string) => value,
    formatMoney: (value: string) => value,
    today: () => '2026-10-08',
  }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const navigateAway = vi.hoisted(() => vi.fn());
vi.mock('./navigate-away', () => ({ navigateAway }));

import { ConnectBankButton } from './connect-bank-button';
import { readPendingLink } from './launchers';
import {
  installPointerPolyfills,
  makeAccount,
  makeBankAccount,
  makeConnection,
  makeProvider,
  renderWithProviders,
} from './test-support';

const CALLBACK = `${window.location.origin}/weldbooks/banking/feeds/callback`;

function respond(providers: unknown, extra: Record<string, unknown> = {}) {
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/bank-connections/providers')) return { data: providers };
    if (path.startsWith('/bank-connections/institutions')) return { data: extra.institutions ?? [] };
    if (path.startsWith('/bank-accounts')) return { data: [makeBankAccount()] };
    return { data: [] };
  });
}

/** A new link opens the connect dialog first (provider, consent notice); go on from it. */
async function continueInConnectDialog(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole('dialog', { name: 'Connect your bank' });
  await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  navigateAway.mockReset();
  permissions.allowed = new Set(['banking:read', 'banking:create', 'banking:update', 'banking:manage']);
  window.sessionStorage.clear();
});

describe('ConnectBankButton', () => {
  it('lets the user choose among the providers that are configured, and redirects for Ponto', async () => {
    const user = userEvent.setup();
    respond({
      country: 'NL',
      providers: [makeProvider('enable_banking', 'redirect'), makeProvider('ponto', 'redirect')],
    });
    api.post.mockResolvedValue({
      data: { provider: 'ponto', kind: 'redirect', url: 'https://auth.ponto.example/authorize?state=s-1', historyDays: 90 },
    });

    renderWithProviders(<ConnectBankButton returnTo="/weldbooks/banking/ba_1" />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    const dialog = await screen.findByRole('dialog', { name: 'Connect your bank' });
    expect(within(dialog).getAllByRole('radio').map((r) => r.getAttribute('value'))).toEqual(['enable_banking', 'ponto']);
    await user.click(within(dialog).getByRole('radio', { name: /Ponto/ }));
    expect(within(dialog).getByText(/sent to your bank to sign in/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(navigateAway).toHaveBeenCalledWith('https://auth.ponto.example/authorize?state=s-1'));
    expect(api.post).toHaveBeenCalledWith('/bank-connections/link-session', {
      provider: 'ponto',
      mode: 'create',
      redirectUrl: CALLBACK,
    });
    expect(readPendingLink()).toMatchObject({
      provider: 'ponto',
      kind: 'redirect',
      state: 's-1',
      returnTo: '/weldbooks/banking/ba_1',
    });
  });

  it('asks for the bank first when the provider needs it (Enable Banking)', async () => {
    const user = userEvent.setup();
    respond(
      { country: 'NL', providers: [makeProvider('enable_banking', 'redirect', { requiresInstitution: true })] },
      {
        institutions: [
          { id: 'ING', name: 'ING', country: 'NL' },
          { id: 'Rabobank', name: 'Rabobank', country: 'NL' },
        ],
      },
    );
    api.post.mockResolvedValue({
      data: { provider: 'enable_banking', kind: 'redirect', url: 'https://eb.example/auth', historyDays: 90 },
    });

    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    const dialog = await screen.findByRole('dialog', { name: 'Connect your bank' });
    const continueButton = within(dialog).getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();
    expect(api.get).toHaveBeenCalledWith('/bank-connections/institutions?provider=enable_banking&country=NL');

    await user.type(within(dialog).getByLabelText('Your bank'), 'rabo');
    expect(within(dialog).queryByRole('radio', { name: 'ING' })).not.toBeInTheDocument();
    await user.click(await within(dialog).findByRole('radio', { name: 'Rabobank' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Personal accounts' }));
    await user.click(continueButton);

    await waitFor(() => expect(navigateAway).toHaveBeenCalledWith('https://eb.example/auth'));
    expect(api.post).toHaveBeenCalledWith('/bank-connections/link-session', {
      provider: 'enable_banking',
      mode: 'create',
      redirectUrl: CALLBACK,
      institution: { id: 'Rabobank', name: 'Rabobank', country: 'NL' },
      psuType: 'personal',
    });
  });

  it('signs a connection in again: link-session in reauth mode, then the browser goes to the bank', async () => {
    const user = userEvent.setup();
    respond({ country: 'NL', providers: [makeProvider('ponto', 'redirect')] });
    const connection = makeConnection({
      status: 'reauth_required',
      accounts: [makeAccount({ bankAccountId: 'ba_1', bankAccountName: 'Operating' })],
    });
    api.post.mockResolvedValue({
      data: { provider: 'ponto', kind: 'redirect', url: 'https://auth.ponto.example/authorize?state=s-2', historyDays: 540 },
    });

    renderWithProviders(<ConnectBankButton mode="reauth" connection={connection} label="Reconnect" />);
    const button = await screen.findByRole('button', { name: 'Reconnect' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => expect(navigateAway).toHaveBeenCalledWith('https://auth.ponto.example/authorize?state=s-2'));
    expect(api.post).toHaveBeenCalledWith('/bank-connections/link-session', {
      provider: 'ponto',
      mode: 'reauth',
      connectionId: 'bkc_1',
      redirectUrl: CALLBACK,
    });
    expect(readPendingLink()).toMatchObject({ provider: 'ponto', mode: 'reauth', connectionId: 'bkc_1', state: 's-2' });
  });

  it('shows nothing the user may not use, and a disabled button when no provider is configured', async () => {
    respond({ country: 'US', providers: [] });
    permissions.allowed = new Set(['banking:read']);
    const first = renderWithProviders(<ConnectBankButton />);
    expect(screen.queryByRole('button', { name: 'Connect bank' })).not.toBeInTheDocument();
    first.unmount();

    permissions.allowed = new Set(['banking:read', 'banking:create']);
    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(button).toBeDisabled();
  });

  it('reports a link that could not start, with what the provider said', async () => {
    const user = userEvent.setup();
    respond({ country: 'US', providers: [makeProvider('ponto', 'redirect')] });
    api.post.mockRejectedValue(Object.assign(new Error('Ponto INVALID_CONFIGURATION'), { status: 502, code: 'UPSTREAM_ERROR' }));

    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await continueInConnectDialog(user);

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith(
      'The bank data provider could not complete the request. Try again in a few minutes. Reported: Ponto INVALID_CONFIGURATION',
    );
    expect(await screen.findByRole('button', { name: 'Connect bank' })).toBeEnabled();
  });

  it('says when a provider is not set up (503)', async () => {
    const user = userEvent.setup();
    respond({ country: 'US', providers: [makeProvider('ponto', 'redirect')] });
    api.post.mockRejectedValue(Object.assign(new Error('Ponto is not configured'), { status: 503, code: 'SERVICE_UNAVAILABLE' }));

    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await continueInConnectDialog(user);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('not set up yet')));
  });
});

describe('ConnectBankButton above the connections the plan includes', () => {
  const billing = { connections: 1, included: 1, billedExtra: 0, unitAmountCents: 500, currency: 'eur', hasPaymentMethod: true, canAddPaid: true };

  function requestError(status: number, code: string) {
    return Object.assign(new Error(code), { status, code });
  }

  function respondWithBilling() {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/bank-connections/providers')) return { data: { country: 'US', providers: [makeProvider('ponto', 'redirect')] } };
      if (path === '/bank-connections/billing') return { data: billing };
      return { data: [] };
    });
  }

  it('says what an extra connection costs, and starts the link once the user agrees', async () => {
    const user = userEvent.setup();
    respondWithBilling();
    let sessions = 0;
    api.post.mockImplementation(async (path: string) => {
      if (path === '/bank-connections/link-session') {
        sessions += 1;
        if (sessions === 1) throw requestError(402, 'BANK_CONNECTION_LIMIT_REACHED');
        return { data: { provider: 'ponto', kind: 'redirect', url: 'https://auth.ponto.example/authorize', historyDays: 540 } };
      }
      return { data: {} };
    });
    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await continueInConnectDialog(user);

    const dialog = await screen.findByRole('dialog', { name: 'Add a paid bank connection?' });
    expect(dialog).toHaveTextContent('Your plan includes 1 bank connection, and it is in use.');
    expect(dialog).toHaveTextContent('€5.00 per month');
    expect(navigateAway).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Add for €5.00/month' }));

    await waitFor(() => expect(navigateAway).toHaveBeenCalledWith('https://auth.ponto.example/authorize'));
    expect(api.post).toHaveBeenLastCalledWith('/bank-connections/link-session', {
      provider: 'ponto',
      mode: 'create',
      redirectUrl: CALLBACK,
      acceptExtraCharge: true,
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('explains when only an admin can add a paid connection', async () => {
    const user = userEvent.setup();
    respondWithBilling();
    api.post.mockRejectedValue(requestError(403, 'BILLING_ADMIN_REQUIRED'));

    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await continueInConnectDialog(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Only workspace admins can add a bank connection that is billed on top of your plan. Ask an admin to connect this bank.',
      ),
    );
  });
});

describe('ConnectBankButton without two-step verification', () => {
  it('points to the security settings when the account has no second factor', async () => {
    const user = userEvent.setup();
    respond({ country: 'US', providers: [makeProvider('ponto', 'redirect')] });
    api.post.mockRejectedValue(Object.assign(new Error('MFA_REQUIRED'), { status: 403, code: 'MFA_REQUIRED' }));

    renderWithProviders(<ConnectBankButton />);
    const button = await screen.findByRole('button', { name: 'Connect bank' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await continueInConnectDialog(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Connecting a bank needs two-step verification. Set up an authenticator app on your account first.',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Set up two-step verification' }) }),
      ),
    );
  });
});
