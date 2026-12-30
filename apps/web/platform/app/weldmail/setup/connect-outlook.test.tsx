import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const api = vi.hoisted(() => ({
  authorizeOutlook: vi.fn(),
  connectOutlook: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailAccounts: api }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => router }));
vi.mock('sonner', () => ({ toast }));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import OutlookMailCallbackClient from '@/app/settings/integrations/outlook-mail/callback-client';
import { ConnectOutlookButton } from './connect-outlook';

const copy = en.mail.outlook;

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('connecting an Outlook mailbox', () => {
  it('asks the server where to sign in, and says when that fails', async () => {
    api.authorizeOutlook.mockRejectedValue(new Error('offline'));
    renderWithProviders(<ConnectOutlookButton />);
    await userEvent.setup().click(screen.getByRole('button', { name: new RegExp(copy.title) }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.connectFailed));
    expect(api.authorizeOutlook).toHaveBeenCalledWith(
      `${window.location.origin}/settings/integrations/outlook-mail/callback`,
    );
    expect(screen.getByRole('button')).toBeEnabled();
  });

  it('opens WeldMail once the sign-in is finished', async () => {
    window.history.replaceState(null, '', '/?code=c&state=s');
    api.connectOutlook.mockResolvedValue({ data: { id: 'mail_1', email: 'ann@acme.example' } });
    renderWithProviders(<OutlookMailCallbackClient />);
    expect(screen.getByRole('status')).toHaveTextContent(copy.connecting);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/weldmail'));
    expect(api.connectOutlook).toHaveBeenCalledExactlyOnceWith({ code: 'c', state: 's' });
    expect(toast.success).toHaveBeenCalledWith(copy.connected.replace('{email}', 'ann@acme.example'));
  });

  it('goes back to the accounts when the person cancelled', async () => {
    window.history.replaceState(null, '', '/?error=access_denied');
    renderWithProviders(<OutlookMailCallbackClient />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/settings/apps/weldmail'));
    expect(toast.error).toHaveBeenCalledWith(copy.cancelled);
    expect(api.connectOutlook).not.toHaveBeenCalled();
  });
});
