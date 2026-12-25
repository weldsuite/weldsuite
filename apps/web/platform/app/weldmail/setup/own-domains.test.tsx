import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const api = vi.hoisted(() => {
  const domain = vi.fn();
  return {
    domain,
    value: {
      mailAccounts: { list: vi.fn(async () => ({ data: [] })) },
      mailDomains: { list: vi.fn(async () => ({ data: [] })) },
      mailWeldMail: { domain, getDomain: domain },
      domains: { list: vi.fn(async () => ({ domains: [] })) },
    },
  };
});

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api.value }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isFeatureAvailable: () => true,
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/app/weldmail/components/mail-access-picker', () => ({
  MailAccessPicker: () => null,
  useMailAccessSelection: () => ({}),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import MailSetupPage from './page';
import { SetupAddAccount } from './setup-add-account';

const answer = (ownDomains?: boolean) =>
  api.domain.mockResolvedValue({ data: { domain: 'acme.weldmail.eu', ownDomains } });

beforeEach(() => api.domain.mockReset());

describe('the ways to a first address', () => {
  const page = en.mail.setupPage;
  const dialog = en.mail.addAccount;

  it('are the WeldMail address only for private people', async () => {
    answer(false);
    renderWithProviders(<MailSetupPage />);
    expect(await screen.findByText(page.weldMailAddress)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(page.customDomainEmail)).not.toBeInTheDocument());
  });

  it('include an own domain for a workspace for work, and on a server that says nothing', async () => {
    answer();
    renderWithProviders(<MailSetupPage />);
    expect(await screen.findByText(page.customDomainEmail)).toBeInTheDocument();
    await waitFor(() => expect(api.domain).toHaveBeenCalled());
    expect(screen.getByText(page.customDomainEmail)).toBeInTheDocument();
  });

  it('are the same in the dialog that adds an address', async () => {
    answer(false);
    const user = userEvent.setup();
    renderWithProviders(<SetupAddAccount label="Add" />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(dialog.weldMailAddress)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(dialog.customDomainEmail)).not.toBeInTheDocument());
  });
});
