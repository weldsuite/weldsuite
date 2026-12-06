import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ReachSettings } from '@weldsuite/app-api-client/schemas/reach';

const api = vi.hoisted(() => ({
  reach: {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    billing: vi.fn(),
    listDomains: vi.fn(),
    listMailboxes: vi.fn(),
  },
}));
const router = vi.hoisted(() => ({ navigate: vi.fn(), search: {} as Record<string, string> }));
const permissions = vi.hoisted(() => ({ can: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: permissions.can, isOwner: false }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => router.navigate,
  useSearch: () => router.search,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import ReachSetupPage from './page';

const emptySettings: ReachSettings = {
  id: 'rs_1',
  senderCompanyName: null,
  senderAddress: null,
  optOutText: null,
  defaultTimezone: 'Europe/Amsterdam',
  defaultSendDays: [1, 2, 3, 4, 5],
  defaultWindowStart: '09:00',
  defaultWindowEnd: '17:00',
  defaultMailboxDailyCap: 30,
  stopOnReplyScope: 'prospect',
  onboardingCompletedAt: null,
};

function renderWizard(step?: string) {
  router.search = step ? { step } : {};
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <ReachSetupPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const fn of Object.values(api.reach)) fn.mockReset();
  router.navigate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  permissions.can.mockReset();
  permissions.can.mockReturnValue(true);
  api.reach.getSettings.mockResolvedValue({ data: emptySettings });
});

afterEach(cleanup);

describe('Setup wizard', () => {
  it('opens on the first step that is not done yet when the URL has no step', async () => {
    renderWizard();
    await waitFor(() =>
      expect(router.navigate).toHaveBeenCalledWith({ to: '/weldreach/setup', search: { step: 'identity' }, replace: true }),
    );
  });

  it('goes to the last step once the sender identity is stored', async () => {
    api.reach.getSettings.mockResolvedValue({
      data: { ...emptySettings, senderCompanyName: 'Acme', senderAddress: 'Street 1', optOutText: 'stop' },
    });
    renderWizard();
    await waitFor(() =>
      expect(router.navigate).toHaveBeenCalledWith({ to: '/weldreach/setup', search: { step: 'done' }, replace: true }),
    );
  });

  it('offers no payment, domain or mailbox step', async () => {
    renderWizard('identity');

    expect(await screen.findByText('Step 1 of 2: Sender')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Payment|Domains|Mailboxes/ })).not.toBeInTheDocument();
    expect(api.reach.billing).not.toHaveBeenCalled();
    expect(api.reach.listDomains).not.toHaveBeenCalled();
    expect(api.reach.listMailboxes).not.toHaveBeenCalled();
  });

  describe('step 1: sender identity', () => {
    it('prefills the opt-out line and asks for the company and address', async () => {
      const user = userEvent.setup();
      renderWizard('identity');

      expect(await screen.findByLabelText('Opt-out line')).toHaveValue(
        'If you would rather not hear from me, reply "stop" and I will not email you again.',
      );
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      expect(await screen.findAllByText('This field is required.')).toHaveLength(2);
      expect(api.reach.updateSettings).not.toHaveBeenCalled();
    });

    it('stores the identity and moves on to the last step', async () => {
      api.reach.updateSettings.mockResolvedValue({ data: emptySettings });
      const user = userEvent.setup();
      renderWizard('identity');

      await user.type(await screen.findByLabelText('Company name'), 'Acme B.V.');
      await user.type(screen.getByLabelText('Company address'), 'Street 1, 1234 AB City');
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      await waitFor(() => expect(api.reach.updateSettings).toHaveBeenCalledTimes(1));
      expect(api.reach.updateSettings.mock.calls[0][0]).toMatchObject({
        senderCompanyName: 'Acme B.V.',
        senderAddress: 'Street 1, 1234 AB City',
      });
      await waitFor(() =>
        expect(router.navigate).toHaveBeenCalledWith({ to: '/weldreach/setup', search: { step: 'done' } }),
      );
    });
  });

  describe('step 2: finish', () => {
    it('completes onboarding and returns to the overview', async () => {
      api.reach.updateSettings.mockResolvedValue({ data: { ...emptySettings, onboardingCompletedAt: '2026-10-12T00:00:00.000Z' } });
      const user = userEvent.setup();
      renderWizard('done');

      await user.click(await screen.findByRole('button', { name: 'Go to overview' }));

      await waitFor(() => expect(api.reach.updateSettings).toHaveBeenCalledWith({ completeOnboarding: true }));
      await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ to: '/weldreach' }));
    });

    it('goes back to the sender step', async () => {
      const user = userEvent.setup();
      renderWizard('done');

      await user.click(await screen.findByRole('button', { name: 'Back' }));
      expect(router.navigate).toHaveBeenCalledWith({ to: '/weldreach/setup', search: { step: 'identity' } });
    });
  });
});
