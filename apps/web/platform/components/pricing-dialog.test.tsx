import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  changePlan: vi.fn(),
  members: 1,
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, info: mocks.toastInfo, error: vi.fn() } }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceSettings: () => ({ data: undefined }) }));
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({
  BillingDetailsDialog: ({ open, onSaved }: { open: boolean; onSaved: () => void }) =>
    open ? (
      <button type="button" onClick={onSaved}>
        save billing details
      </button>
    ) : null,
}));
vi.mock('@/components/partner/territory-screen', () => ({
  TerritoryDialog: ({ details }: { details: { partner: { name: string } } | null }) =>
    details ? <p>sold by {details.partner.name}</p> : null,
}));

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get, post: mocks.post }) }),
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSubscription: () => ({ data: undefined }),
  usePlanLimits: () => ({ data: { data: { currentUsage: { memberCount: mocks.members } } } }),
  useChangePlan: () => ({ mutateAsync: mocks.changePlan }),
}));
vi.mock('@/hooks/queries/use-partner-queries', () => ({ useManagedBilling: () => ({ data: null }) }));
vi.mock('@/components/billing/enterprise-contact-form', () => ({
  EnterpriseContactForm: ({ trigger }: { trigger: ReactNode }) => <>{trigger}</>,
}));
vi.mock('@number-flow/react', () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  const plural = (count: number, forms: { one: string; other: string }) =>
    interpolate(count === 1 ? forms.one : forms.other, { count });
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate, plural }) };
});

import { ApiError } from '@weldsuite/api-client';
import { PricingDialog } from './pricing-dialog';

const plan = (over: Record<string, unknown>) => ({
  id: 'plan_x',
  name: 'Plan',
  slug: 'plan',
  monthlyPrice: 0,
  yearlyPrice: 0,
  currency: 'EUR',
  maxMembers: null,
  isPerSeatPricing: true,
  emailsPerMonth: 1000,
  aiCreditsPerMonth: 100,
  isActive: true,
  displayOrder: 0,
  highlighted: false,
  requiresContact: false,
  hasApiAccess: true,
  ...over,
});

const PLANS = [
  plan({ id: 'plan_free', name: 'Free', slug: 'free', displayOrder: 0 }),
  plan({ id: 'plan_starter', name: 'Starter', slug: 'starter', displayOrder: 1, monthlyPrice: 1200 }),
  plan({ id: 'plan_business', name: 'Business', slug: 'business', displayOrder: 2, monthlyPrice: 2500 }),
];

const subscriptionOn = (planId: string, planName: string) => ({
  id: 'sub_1',
  planId,
  planName,
  status: 'active',
  cycle: 'monthly',
  purchasedSeats: 1,
  usedSeats: 1,
});

function answer(subscription: ReturnType<typeof subscriptionOn> | null) {
  mocks.get.mockResolvedValue({ data: { plans: PLANS, subscription } });
}

describe('PricingDialog', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.post.mockReset();
    mocks.changePlan.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.members = 1;
  });

  it('does not offer Free to a workspace on another plan', async () => {
    answer(subscriptionOn('plan_starter', 'Starter'));
    render(<PricingDialog open onOpenChange={() => undefined} />);

    expect(await screen.findByRole('heading', { name: 'Business' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Starter' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Free' })).not.toBeInTheDocument();
  });

  it('does not offer Free to a workspace without a plan', async () => {
    answer(null);
    render(<PricingDialog open onOpenChange={() => undefined} />);

    expect(await screen.findByRole('heading', { name: 'Business' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Free' })).not.toBeInTheDocument();
  });

  it('lists Free as the current plan of a workspace still on it', async () => {
    answer(subscriptionOn('plan_free', 'Free'));
    render(<PricingDialog open onOpenChange={() => undefined} />);

    expect(await screen.findByRole('heading', { name: 'Free' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Business' })).toBeInTheDocument();
  });

  it('leaves out the plans it is told to exclude', async () => {
    answer(subscriptionOn('plan_free', 'Free'));
    render(<PricingDialog open onOpenChange={() => undefined} excludePlans={['starter']} />);

    expect(await screen.findByRole('heading', { name: 'Business' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Starter' })).not.toBeInTheDocument();
  });

  it('sells one price including VAT without seats', async () => {
    mocks.post.mockResolvedValue({ data: { canDowngrade: true, blockers: [], lockedApps: [] } });
    mocks.changePlan.mockResolvedValue({ success: true });
    const family = plan({
      id: 'plan_family',
      name: 'Family',
      slug: 'family',
      displayOrder: 1,
      monthlyPrice: 2400,
      yearlyPrice: 24000,
      maxMembers: 6,
      flatPrice: true,
      priceIncludesVat: true,
    });
    mocks.get.mockResolvedValue({ data: { plans: [family], subscription: null } });
    const user = userEvent.setup();
    render(<PricingDialog open onOpenChange={() => undefined} />);

    expect(await screen.findByText('Per month incl. VAT')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upgrade' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Up to 6 people for one price')).toBeInTheDocument();
    expect(within(dialog).getByText('VAT included in the price')).toBeInTheDocument();
    expect(within(dialog).getByText('Total incl. VAT').parentElement?.parentElement).toHaveTextContent('€24.00');
    expect(within(dialog).queryByText('Seats')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Continue to checkout' }));
    await waitFor(() =>
      expect(mocks.changePlan).toHaveBeenCalledWith({ planId: 'plan_family', seats: 1, cycle: 'monthly' }),
    );
  });

  describe('checkout', () => {
    const allowed = { data: { canDowngrade: true, blockers: [], lockedApps: [] } };

    /** Opens the checkout of Business in a workspace on Starter with five members. */
    async function openCheckout(onOpenChange: (open: boolean) => void = () => undefined) {
      mocks.members = 5;
      mocks.post.mockResolvedValue(allowed);
      answer(subscriptionOn('plan_starter', 'Starter'));
      const user = userEvent.setup();
      render(<PricingDialog open onOpenChange={onOpenChange} />);
      await user.click(await screen.findByRole('button', { name: 'Upgrade' }));
      return { pay: () => user.click(screen.getByRole('button', { name: 'Continue to checkout' })) };
    }

    it('starts at the seats in use and offers no extra emails', async () => {
      mocks.changePlan.mockResolvedValue({ success: true });
      const { pay } = await openCheckout();

      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.queryByText(/emails/i)).not.toBeInTheDocument();
      await pay();
      await waitFor(() =>
        expect(mocks.changePlan).toHaveBeenCalledWith({ planId: 'plan_business', seats: 5, cycle: 'monthly' }),
      );
    });

    it('stays open and says why when the server refuses', async () => {
      const onOpenChange = vi.fn();
      mocks.changePlan.mockRejectedValue(new Error('Pay the outstanding invoice first.'));
      const { pay } = await openCheckout(onOpenChange);
      await pay();

      expect(await screen.findByRole('alert')).toHaveTextContent('Pay the outstanding invoice first.');
      expect(screen.getByRole('button', { name: 'Continue to checkout' })).toBeEnabled();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('shows what to do first in the checkout', async () => {
      const { pay } = await openCheckout();
      mocks.post.mockResolvedValue({ data: { canDowngrade: false, blockers: ['Remove 2 members'] } });
      await pay();

      expect(await screen.findByText('Remove 2 members')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue to checkout' })).toBeInTheDocument();
      expect(mocks.changePlan).not.toHaveBeenCalled();
    });

    it('asks for the billing details and tries again once they are saved', async () => {
      mocks.changePlan
        .mockRejectedValueOnce(new ApiError('details', 400, { error: { code: 'BILLING_DETAILS_REQUIRED' } }))
        .mockResolvedValueOnce({ success: true });
      const { pay } = await openCheckout();
      await pay();
      // Not user-event: the stub isn't a dialog of its own, so it sits under the modal checkout.
      fireEvent.click(await screen.findByText('save billing details'));

      await waitFor(() => expect(mocks.changePlan).toHaveBeenCalledTimes(2));
      expect(mocks.changePlan.mock.calls[1]).toEqual(mocks.changePlan.mock.calls[0]);
    });

    it('goes to the payment page when the saved card is refused', async () => {
      const location = { href: '' };
      vi.stubGlobal('location', location);
      try {
        const onOpenChange = vi.fn();
        mocks.changePlan.mockResolvedValue({ paymentRequired: true, paymentUrl: 'https://pay.example/1' });
        const { pay } = await openCheckout(onOpenChange);
        await pay();

        await waitFor(() => expect(location.href).toBe('https://pay.example/1'));
        expect(onOpenChange).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('says who sells WeldSuite in a partner\'s country', async () => {
      mocks.changePlan.mockRejectedValue(
        new ApiError('territory', 409, {
          error: { code: 'PARTNER_TERRITORY', details: { country: 'BR', partner: { name: 'Solda' } } },
        }),
      );
      const { pay } = await openCheckout();
      await pay();

      expect(await screen.findByText('sold by Solda')).toBeInTheDocument();
    });

    it('says when a scheduled change takes effect', async () => {
      const onOpenChange = vi.fn();
      mocks.changePlan.mockResolvedValue({ success: true, scheduled: true, effectiveAt: '2027-01-15T12:00:00Z' });
      const { pay } = await openCheckout(onOpenChange);
      await pay();

      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/takes effect on 15.*2027/));
    });
  });
});
