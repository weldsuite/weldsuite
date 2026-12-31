import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const signIn = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/app/weldmail/setup/connect-outlook', () => ({ useOutlookSignIn: () => ({ signIn, leaving: false }) }));
vi.mock('@/hooks/queries/use-mail-queries', () => ({ useDeleteMailAccount: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMembers: () => ({ data: undefined }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/settings/member-detail-panel', () => ({ MemberDetailPanel: () => null }));
vi.mock('./ai-settings-dialog', () => ({ AiSettingsDialog: () => null }));
vi.mock('./manage-access-dialog', () => ({ ManageAccessDialog: () => null }));
vi.mock('./edit-account-dialog', () => ({ EditAccountDialog: () => null }));

import { I18nProvider } from '@weldsuite/i18n/provider';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { EmailAccountsList, type EmailAccount } from './email-accounts-list';

const copy = en.settings.weldmail.accounts;
const outlook = (status: EmailAccount['status']) =>
  ({ id: 'mail_1', name: 'Ann', email: 'ann@acme.example', provider: 'outlook', status }) as EmailAccount;

const show = (account: EmailAccount) =>
  render(
    <I18nProvider>
      <EmailAccountsList accounts={[account]} />
    </I18nProvider>,
  );

beforeEach(() => {
  signIn.mockClear();
  setRuntimeConfig(null);
});

describe('EmailAccountsList', () => {
  it('offers to connect a signed-out Outlook mailbox again', async () => {
    const user = userEvent.setup();
    show(outlook('error'));
    expect(screen.getByText(copy.signedOut)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: copy.openMenu }));
    await user.click(await screen.findByRole('menuitem', { name: copy.menuReconnect }));
    expect(signIn).toHaveBeenCalledOnce();
  });

  it('offers nothing to connect while the mailbox works', async () => {
    show(outlook('active'));
    expect(screen.queryByText(copy.signedOut)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: copy.openMenu }));
    expect(await screen.findAllByRole('menuitem')).not.toHaveLength(0);
    expect(screen.queryByRole('menuitem', { name: copy.menuReconnect })).toBeNull();
  });
});
