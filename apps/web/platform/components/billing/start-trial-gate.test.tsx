import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  plans: vi.fn(),
  startTrial: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: mocks.toastInfo, error: mocks.toastError } }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'Acme' } }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useBillingPlans: () => mocks.plans(),
  useStartTrial: () => ({ mutateAsync: mocks.startTrial, isPending: false, isSuccess: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({
    data: {
      data: {
        email: 'billing@acme.test',
        legalName: 'Acme B.V.',
        addressLine1: 'Keizersgracht 100',
        city: 'Amsterdam',
        postalCode: '1015 AA',
        country: 'NL',
      },
    },
  }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: mocks.saveSettings, isPending: false }),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { StartTrialGate } from './start-trial-gate';

const plan = (slug: string, name: string, monthlyPrice: number, displayOrder: number) => ({
  id: `plan_${slug}`,
  slug,
  name,
  monthlyPrice,
  currency: 'EUR',
  isPerSeatPricing: true,
  isActive: true,
  displayOrder,
  highlighted: false,
  requiresContact: false,
});

const SUBSCRIPTION = {
  id: 'sub_1',
  planId: null,
  planName: 'Free',
  planSlug: 'free',
  status: 'active',
  cycle: 'monthly' as const,
  purchasedSeats: 0,
  usedSeats: 3,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  paidPlanRequired: false,
  trialExpiredAt: null,
  scheduledDeletionAt: '2027-01-09T00:00:00.000Z',
  isLocked: false,
  trialAvailable: true,
  trialDays: 14,
  trialEndsAt: null,
};

function renderGate(view: 'choose' | 'ask-owner' | 'starting' | 'slow' | 'failed' = 'choose') {
  const onTryAgain = vi.fn();
  const onCheckAgain = vi.fn();
  render(<StartTrialGate view={view} subscription={SUBSCRIPTION} onTryAgain={onTryAgain} onCheckAgain={onCheckAgain} />);
  return { onTryAgain, onCheckAgain };
}

describe('StartTrialGate', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.plans.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        plans: [plan('free', 'Free', 0, 0), plan('starter', 'Starter', 1200, 1), plan('business', 'Business', 2900, 2)],
      },
    });
    vi.stubGlobal('location', { href: 'https://app.test/', search: '' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers Starter and Business with Business preselected, never Free', () => {
    renderGate();
    expect(screen.getByRole('heading', { name: 'Start your 14-day free trial' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Free/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Starter/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /Business/ })).toBeChecked();
    expect(screen.getByLabelText('Seats')).toHaveValue(3);
  });

  it('says nothing is paid today, what is charged when, and when the workspace is deleted', () => {
    renderGate();
    expect(screen.getByText(/Nothing to pay today: we check your payment method with €0\.02/)).toBeInTheDocument();
    expect(screen.getByText(/You are charged €87 on/)).toBeInTheDocument();
    expect(screen.getByText(/this workspace is deleted on/)).toBeInTheDocument();
  });

  it('names the payment methods a trial starts with', () => {
    renderGate();
    expect(screen.getByText(/add a payment method to begin: a card, iDEAL or Bancontact/)).toBeInTheDocument();
  });

  it('starts the trial with the chosen plan, seats and cycle and redirects to Mollie', async () => {
    mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('radio', { name: /Starter/ }));
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/card'));
    expect(mocks.startTrial).toHaveBeenCalledWith({ planId: 'plan_starter', seats: 3, cycle: 'monthly' });
  });

  it('sits below dialogs, so the billing details dialog opens over it', () => {
    renderGate();
    // Dialogs (and their overlay) are z-50: a gate above that hides the
    // billing details dialog it opens, leaving only the toast.
    const layer = /(?:^|\s)z-(\d+)(?:\s|$)/.exec(screen.getByRole('main').className);
    expect(layer).not.toBeNull();
    expect(Number(layer?.[1])).toBeLessThan(50);
  });

  it('asks for billing details first, and starts the trial once after they are saved', async () => {
    mocks.saveSettings.mockResolvedValue({ data: {} });
    mocks.startTrial
      .mockRejectedValueOnce(
        new ApiError('Billing details required', 400, {
          error: { code: 'BILLING_DETAILS_REQUIRED', message: 'Billing details required' },
        }),
      )
      .mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(en.settings.billing.mollie.billingDetailsRequired));
    const save = await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails });
    await user.click(save);

    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/card'));
    // Saving the dialog starts the trial again once, not a second time through the trial form.
    expect(mocks.startTrial).toHaveBeenCalledTimes(2);
  });

  it('tells a person who cannot manage billing to ask an owner or admin', () => {
    renderGate('ask-owner');
    expect(screen.getByText('Ask an owner or admin to start the trial.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start 14-day free trial' })).not.toBeInTheDocument();
  });

  it('shows the starting state while the webhook settles', () => {
    renderGate('starting');
    expect(screen.getByRole('heading', { name: 'Starting your trial…' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('offers a manual check when the wait ran out', async () => {
    const user = userEvent.setup();
    const { onCheckAgain } = renderGate('slow');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(onCheckAgain).toHaveBeenCalled();
  });

  it('offers a retry when the payment step failed', async () => {
    const user = userEvent.setup();
    const { onTryAgain } = renderGate('failed');
    expect(screen.getByRole('heading', { name: 'Your trial has not started' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onTryAgain).toHaveBeenCalled();
  });
});
