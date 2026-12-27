import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ replace: vi.fn(), refetch: vi.fn(), accounts: {} as Record<string, unknown> }));

vi.mock('@/lib/router', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@/hooks/queries/use-mail-queries', () => ({ useMailAccounts: () => mocks.accounts }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});

import ComposeRedirectPage from './page';

describe('ComposeRedirectPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a new mail from the default mailbox', () => {
    mocks.accounts = { data: { data: [{ id: 'acc_1' }, { id: 'acc_2', isDefault: true }] }, isLoading: false };
    render(<ComposeRedirectPage />);
    expect(mocks.replace).toHaveBeenCalledWith('/weldmail/acc_2/inbox/compose');
  });

  it('says that the mail could not be loaded, and tries again, when the request failed', async () => {
    mocks.accounts = { data: undefined, isLoading: false, isError: true, refetch: mocks.refetch };
    render(<ComposeRedirectPage />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.mail.shared.failedToLoadMail);
    expect(screen.queryByText(en.mail.accounts.noEmailAccount)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.retry }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });
});
