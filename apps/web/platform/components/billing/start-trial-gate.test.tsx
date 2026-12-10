import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  plans: vi.fn(),
  startTrial: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: mocks.toastError } }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'Acme' } }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useBillingPlans: () => mocks.plans(),
  useStartTrial: () => ({ mutateAsync: mocks.startTrial, isPending: false, isSuccess: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({ data: { data: null } }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({ BillingDetailsDialog: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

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

  it('says nothing is charged today, what the card is charged, and when the workspace is deleted', () => {
    renderGate();
    expect(screen.getByText(/No charge today\. Your card is charged €87 on/)).toBeInTheDocument();
    expect(screen.getByText(/this workspace is deleted on/)).toBeInTheDocument();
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

  it('offers a retry when the card step failed', async () => {
    const user = userEvent.setup();
    const { onTryAgain } = renderGate('failed');
    expect(screen.getByRole('heading', { name: 'Your trial has not started' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onTryAgain).toHaveBeenCalled();
  });
});
