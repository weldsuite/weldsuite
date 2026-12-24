import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  subscription: vi.fn(),
  checkoutStatus: vi.fn(),
  refetch: vi.fn(),
  permissions: vi.fn(),
  plans: vi.fn(),
  changePlan: vi.fn(),
  saveSettings: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: mocks.toastInfo, error: vi.fn() } }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'Acme' } }) }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => mocks.permissions() }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSubscription: (options: unknown) => mocks.subscription(options),
  useBillingCheckoutStatus: (id: string | null) => mocks.checkoutStatus(id),
  useBillingPlans: () => mocks.plans(),
  useChangePlan: () => ({ mutateAsync: mocks.changePlan, isPending: false }),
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
vi.mock('./start-trial-gate', () => ({
  StartTrialGate: ({ view, onTryAgain, onCheckAgain }: { view: string; onTryAgain: () => void; onCheckAgain: () => void }) => (
    <div>
      <p>trial gate: {view}</p>
      <button type="button" onClick={onTryAgain}>
        try again
      </button>
      <button type="button" onClick={onCheckAgain}>
        check again
      </button>
    </div>
  ),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { WorkspaceLockGate } from './workspace-lock-gate';

const WAITING_FOR_TRIAL = { id: 'sub_1', planId: null, isLocked: false, trialAvailable: true, trialDays: 14 };
const LOCKED = { id: 'sub_1', planId: null, isLocked: true, trialAvailable: false, scheduledDeletionAt: null };
const TRIALING = { id: 'sub_1', planId: 'plan_business', status: 'trialing', isLocked: false, trialAvailable: false };

function answer(subscription: unknown) {
  mocks.subscription.mockReturnValue({ data: subscription, isLoading: false, refetch: mocks.refetch });
}

function renderGate() {
  return render(
    <WorkspaceLockGate>
      <p>the app</p>
    </WorkspaceLockGate>,
  );
}

/** The poll interval the gate asked for in its latest render. */
function lastPoll(): unknown {
  return (mocks.subscription.mock.lastCall?.[0] as { refetchInterval?: unknown } | undefined)?.refetchInterval;
}

describe('WorkspaceLockGate and the trial', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.permissions.mockReturnValue({ isOwner: true, role: 'OWNER', can: () => true });
    mocks.checkoutStatus.mockReturnValue({ data: undefined });
    mocks.plans.mockReturnValue({ data: { plans: [{ id: 'plan_business', slug: 'business' }] }, isLoading: false });
    window.history.replaceState({}, '', '/weldcrm');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('shows the trial screen instead of the app while no trial has started', () => {
    answer(WAITING_FOR_TRIAL);
    renderGate();

    expect(screen.getByText('trial gate: choose')).toBeTruthy();
    expect(screen.queryByText('the app')).toBeNull();
    expect(lastPoll()).toBe(false);
  });

  it('asks a member who cannot manage billing to get an owner or admin', () => {
    mocks.permissions.mockReturnValue({ isOwner: false, role: 'MEMBER', can: () => false });
    answer(WAITING_FOR_TRIAL);
    renderGate();

    expect(screen.getByText('trial gate: ask-owner')).toBeTruthy();
  });

  it('waits for the trial after the card step and polls the subscription', async () => {
    window.history.replaceState({}, '', '/settings/billing?checkout=bpy_1');
    mocks.checkoutStatus.mockReturnValue({ data: { id: 'bpy_1', status: 'pending', purpose: 'trial' } });
    answer(WAITING_FOR_TRIAL);
    renderGate();

    expect(screen.getByText('trial gate: starting')).toBeTruthy();
    expect(mocks.checkoutStatus).toHaveBeenLastCalledWith('bpy_1');
    expect(lastPoll()).toBe(2000);

    await userEvent.click(screen.getByRole('button', { name: 'check again' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('offers the plan choice again when the card step failed', async () => {
    window.history.replaceState({}, '', '/settings/billing?checkout=bpy_1');
    mocks.checkoutStatus.mockReturnValue({ data: { id: 'bpy_1', status: 'failed', purpose: 'trial' } });
    answer(WAITING_FOR_TRIAL);
    renderGate();

    expect(screen.getByText('trial gate: failed')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'try again' }));

    expect(screen.getByText('trial gate: choose')).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it('opens the app once the trial runs, and leaves the checkout in the URL to the billing page', () => {
    window.history.replaceState({}, '', '/settings/billing?checkout=bpy_1');
    answer(TRIALING);
    renderGate();

    expect(screen.getByText('the app')).toBeTruthy();
    expect(window.location.search).toBe('?checkout=bpy_1');
    expect(mocks.checkoutStatus).toHaveBeenLastCalledWith(null);
    expect(lastPoll()).toBe(false);
  });

  it('asks a locked workspace for billing details first, and checks out once they are saved', async () => {
    vi.stubGlobal('location', { href: 'https://app.test/', search: '', pathname: '/weldcrm' });
    mocks.saveSettings.mockResolvedValue({ data: {} });
    mocks.changePlan
      .mockRejectedValueOnce(
        new ApiError('Billing details required', 400, { error: { code: 'BILLING_DETAILS_REQUIRED' } }),
      )
      .mockResolvedValue({ url: 'https://www.mollie.com/checkout/retry' });
    answer(LOCKED);
    renderGate();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.settings.billing.lockout.addPaymentMethod }));

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(en.settings.billing.mollie.billingDetailsRequired));
    await user.click(await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails }));

    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/retry'));
    expect(mocks.changePlan).toHaveBeenCalledTimes(2);
    expect(mocks.changePlan).toHaveBeenLastCalledWith({ planId: 'plan_business', seats: 1, cycle: 'monthly' });
    vi.unstubAllGlobals();
  });

  it('takes a locked personal workspace back to its own plan, for one seat', async () => {
    vi.stubGlobal('location', { href: 'https://app.test/', search: '', pathname: '/weldcrm' });
    const personalPlan = (id: string, maxMembers: number) => ({
      id: `plan_${id}`,
      slug: id,
      name: id,
      monthlyPrice: 2400,
      flatPrice: true,
      maxMembers,
      displayOrder: maxMembers,
    });
    mocks.plans.mockReturnValue({ data: { plans: [personalPlan('personal', 1), personalPlan('family', 6)] }, isLoading: false });
    mocks.changePlan.mockResolvedValue({ url: 'https://www.mollie.com/checkout/family' });
    answer({ ...LOCKED, planId: 'plan_family', usedSeats: 4 });
    renderGate();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.settings.billing.lockout.addPaymentMethod }));

    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/family'));
    expect(mocks.changePlan).toHaveBeenCalledWith({ planId: 'plan_family', seats: 1, cycle: 'monthly' });
    vi.unstubAllGlobals();
  });
});
