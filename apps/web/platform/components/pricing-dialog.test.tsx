import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  changePlan: vi.fn(),
}));

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get, post: mocks.post }) }),
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSubscription: () => ({ data: undefined }),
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
    mocks.changePlan.mockReset();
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
});
