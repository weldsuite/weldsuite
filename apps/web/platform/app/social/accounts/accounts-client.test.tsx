import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  create: vi.fn(),
  remove: vi.fn(),
  connect: vi.fn(),
  replace: vi.fn(),
  accounts: [] as object[],
  apps: [] as object[],
  search: '',
  can: true,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale, format: (text: string, v: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(v[key])) }) };
});
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ replace: m.replace }),
  useSearchParams: () => new URLSearchParams(m.search),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => m.can }) }));
vi.mock('@/hooks/queries/use-social-queries', () => ({
  useSocialAccounts: () => ({ data: { data: m.accounts }, isLoading: false, isError: false }),
  useCreateSocialAccount: () => ({ mutateAsync: m.create, isPending: false }),
  useSocialApps: () => ({ data: { data: m.apps } }),
  useConnectSocialAccount: () => ({ mutateAsync: m.connect, isPending: false }),
  useDisconnectSocialAccount: () => ({ mutateAsync: m.remove, isPending: false }),
}));

import { toast } from 'sonner';
import { AccountsClient } from './accounts-client';

const ts = en.social.accounts;
const shop = { id: 'sac_1', platform: 'facebook', name: 'Shop', username: 'shop', status: 'active' };
const addButton = () => screen.getByRole('button', { name: ts.addAccount });

beforeEach(() => {
  vi.clearAllMocks();
  m.accounts = [];
  m.apps = [];
  m.search = '';
  m.can = true;
  m.create.mockResolvedValue({ data: { id: 'sac_2' } });
  m.remove.mockResolvedValue(undefined);
});

describe('the WeldSocial accounts', () => {
  it('can be added by hand, the first one too', async () => {
    render(<AccountsClient />);
    await userEvent.click(addButton());
    await userEvent.selectOptions(screen.getByLabelText(ts.network), 'linkedin');
    await userEvent.type(screen.getByLabelText(ts.name), 'Acme');
    await userEvent.type(screen.getByLabelText(ts.handle), '@acme');
    await userEvent.type(screen.getByLabelText(ts.profileLink), 'https://www.linkedin.com/company/acme');
    await userEvent.click(addButton());
    await waitFor(() =>
      expect(m.create).toHaveBeenCalledWith({
        platform: 'linkedin',
        name: 'Acme',
        username: 'acme',
        profileUrl: 'https://www.linkedin.com/company/acme',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('are not added twice, without a name or with a broken link', async () => {
    m.accounts = [shop];
    render(<AccountsClient />);
    await userEvent.click(addButton());
    await userEvent.type(screen.getByLabelText(ts.handle), 'Shop');
    await userEvent.type(screen.getByLabelText(ts.profileLink), 'shop');
    await userEvent.click(addButton());
    expect(await screen.findByText(ts.nameRequired)).toBeTruthy();
    expect(screen.getByText(ts.linkInvalid)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(ts.name), 'Shop');
    await userEvent.clear(screen.getByLabelText(ts.profileLink));
    await userEvent.click(addButton());
    expect(await screen.findByText(ts.alreadyAdded)).toBeTruthy();
    expect(m.create).not.toHaveBeenCalled();
  });

  it('are removed once that is confirmed', async () => {
    m.accounts = [shop];
    render(<AccountsClient />);
    await userEvent.click(screen.getByRole('button', { name: ts.disconnectAccount }));
    expect(screen.getByRole('dialog', { name: 'Remove Shop?' })).toBeTruthy();
    expect(m.remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: ts.disconnectAccount }));
    expect(m.remove).toHaveBeenCalledWith('sac_1');
  });

  it('are only listed for someone who may not change them', () => {
    m.accounts = [shop];
    m.can = false;
    render(<AccountsClient />);
    expect(screen.getByText('Shop')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('are connected at the networks this install has an app at', async () => {
    m.apps = [{ id: 'meta', platforms: ['facebook', 'instagram'] }];
    m.accounts = [
      shop,
      { ...shop, id: 'sac_2', name: 'Live', metadata: { connectedAt: '2027-01-04T09:00:00.000Z' } },
      { ...shop, id: 'sac_3', name: 'Lost', status: 'pending_reauth', metadata: { connectedAt: '2027-01-04T09:00:00.000Z' } },
    ];
    render(<AccountsClient />);
    expect(screen.getByText(en.social.publishing.planning)).toBeTruthy();
    expect(screen.getByText(en.social.publishing.connected)).toBeTruthy();
    expect(screen.getByText(en.social.publishing.reconnect)).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.social.publishing.connectLinkedin })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.social.publishing.connectMeta }));
    expect(m.connect).toHaveBeenCalledWith('meta');
  });

  it('say how connecting went when the network sends the member back', () => {
    m.search = 'connected=2';
    const { unmount } = render(<AccountsClient />);
    expect(toast.success).toHaveBeenCalledWith('Accounts connected: 2', expect.anything());
    expect(m.replace).toHaveBeenCalledWith('/social/accounts');
    unmount();
    m.search = 'connectError=denied';
    render(<AccountsClient />);
    expect(toast.error).toHaveBeenCalledWith(
      en.social.publishing.connectFailed,
      expect.objectContaining({ description: en.social.publishing.connectErrors.denied }),
    );
  });
});
