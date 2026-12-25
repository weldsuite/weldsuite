import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  changePlan: vi.fn(),
  updateSeats: vi.fn(),
  saveSettings: vi.fn(),
  invoiceLinkClick: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  provider: vi.fn(),
  vat: vi.fn(),
  refreshVat: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError, info: mocks.toastInfo },
}));
vi.mock('@/lib/edition', () => ({ billingProvider: () => mocks.provider() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get, post: mocks.post }) }),
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  usePlanLimits: () => ({ data: { data: { maxMembers: 5, currentUsage: { memberCount: 2 } } } }),
  useInvoices: () => ({ data: { data: [] } }),
  useSeatPrice: () => ({ data: undefined }),
  useSubscription: () => ({ data: undefined }),
  useChangePlan: () => ({ mutateAsync: mocks.changePlan }),
  useUpdateSeats: () => ({ mutateAsync: mocks.updateSeats }),
  useBillingVat: () => mocks.vat(),
  useRefreshBillingVat: () => mocks.refreshVat,
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useAvailableApps: () => ({
    data: [
      { code: 'weldmail', name: 'WeldMail' },
      { code: 'weldcrm', name: 'WeldCRM' },
      { code: 'weldreach', name: 'WeldReach', requiresApproval: true },
    ],
  }),
  useWorkspaceSettings: () => ({
    data: {
      data: {
        email: 'billing@acme.nl',
        legalName: 'Acme B.V.',
        addressLine1: 'Keizersgracht 100',
        country: 'NL',
        city: 'Amsterdam',
        postalCode: '1015 AA',
      },
    },
  }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: mocks.saveSettings, isPending: false }),
}));
vi.mock('@/hooks/use-invoice-document', () => ({ useInvoiceLinkClick: () => mocks.invoiceLinkClick }));
vi.mock('@/components/billing/enterprise-contact-form', () => ({
  EnterpriseContactForm: ({ trigger }: { trigger: ReactNode }) => <>{trigger}</>,
}));
vi.mock('@/components/partner/partner-contact', () => ({
  PartnerContactLinks: () => null,
  PartnerLogo: () => null,
}));
vi.mock('@/components/partner/territory-screen', () => ({ TerritoryDialog: () => null }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@number-flow/react', () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { BillingSettingsSection } from './billing-settings-section';

const mollie = en.settings.billing.mollie;

const plan = (over: Record<string, unknown>) => ({
  id: 'plan_x',
  name: 'Plan',
  slug: 'plan',
  monthlyPrice: 0,
  currency: 'EUR',
  maxMembers: 10,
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
  plan({ id: 'plan_business', name: 'Business', slug: 'business', displayOrder: 1, monthlyPrice: 2900, yearlyPrice: 29000 }),
];

const SUBSCRIPTION = {
  id: 'sub_1',
  planId: 'plan_free',
  planName: 'Free',
  status: 'active',
  cycle: 'monthly',
  pricePerCycle: 0,
  purchasedSeats: 2,
  usedSeats: 2,
};

/** `GET /billing/vat` for a Dutch business: domestic, 21%. */
const VAT_NL = {
  missing: [],
  country: 'NL',
  vatNumber: 'NL123456789B01',
  vatNumberStatus: 'valid',
  vat: { treatment: 'domestic', rateBps: 2100, country: 'NL' },
};

const vatAnswer = (data: unknown) => ({ data, isLoading: false, isError: false });

const UPGRADE = 'sweep.settings.billing.upgrade';
const CONTINUE = 'sweep.settings.billing.checkout.continueToCheckout';

async function openCheckout() {
  const user = userEvent.setup();
  render(<BillingSettingsSection />);
  const [upgrade] = await screen.findAllByRole('button', { name: UPGRADE });
  await user.click(upgrade);
  const confirm = await screen.findByRole('button', { name: CONTINUE });
  return { user, confirm };
}

describe('BillingSettingsSection (Mollie)', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.provider.mockReturnValue('mollie');
    mocks.get.mockResolvedValue({ data: { plans: PLANS, subscription: SUBSCRIPTION, partnerManaged: null } });
    mocks.saveSettings.mockResolvedValue({ data: {} });
    mocks.post.mockResolvedValue({ data: { canDowngrade: true, blockers: [], lockedApps: [] } });
    mocks.vat.mockReturnValue(vatAnswer(VAT_NL));
    vi.stubGlobal('location', { href: 'https://app.test/settings/billing' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the excluding-VAT note on the plans and the VAT in the checkout', async () => {
    const { confirm } = await openCheckout();

    // Plans view note, behind the dialog.
    expect(screen.getAllByText(mollie.excludingVat)).toHaveLength(1);
    expect(confirm).toBeEnabled();

    // 2 seats of Business at €29 a month: €58, 21% Dutch VAT €12.18, €70.18 in all.
    expect(screen.getByText('NL123456789B01')).toBeInTheDocument();
    expect(screen.getByText('VAT 21%')).toBeInTheDocument();
    expect(screen.getByText('€12.18')).toBeInTheDocument();
    expect(screen.getByText('VAT of Netherlands.')).toBeInTheDocument();
    expect(screen.getByText(`${mollie.totalInclVat} / sweep.settings.billing.month`)).toBeInTheDocument();
    expect(screen.getByText('€70.18')).toBeInTheDocument();
  });

  it('starts the checkout on monthly billing', async () => {
    await openCheckout();
    expect(screen.getByRole('combobox')).toHaveTextContent('sweep.settings.billing.checkout.monthlyPrice');
  });

  it('reverse-charges an EU business whose VAT number VIES accepts', async () => {
    mocks.vat.mockReturnValue(
      vatAnswer({
        missing: [],
        country: 'BE',
        vatNumber: 'BE0123456789',
        vatNumberStatus: 'valid',
        vat: { treatment: 'reverse_charge', rateBps: 0, country: 'BE' },
      }),
    );
    await openCheckout();

    expect(screen.getByText('VAT 0%')).toBeInTheDocument();
    expect(screen.getByText('€0')).toBeInTheDocument();
    expect(screen.getByText('Reverse charge: you account for the VAT in Belgium.')).toBeInTheDocument();
    // Subtotal and total are the same €58.
    expect(screen.getAllByText('€58').length).toBeGreaterThanOrEqual(2);
  });

  it('charges the customer country rate when VIES does not confirm the VAT number', async () => {
    mocks.vat.mockReturnValue(
      vatAnswer({
        missing: [],
        country: 'DE',
        vatNumber: 'DE123456789',
        vatNumberStatus: 'invalid',
        vat: { treatment: 'oss', rateBps: 1900, country: 'DE' },
      }),
    );
    await openCheckout();

    expect(screen.getByText('VAT 19%')).toBeInTheDocument();
    expect(screen.getByText(mollie.vatNumberNotConfirmed)).toBeInTheDocument();
  });

  it.each([
    ['none', 'VAT of Netherlands.'],
    ['invalid', mollie.vatNumberNotConfirmed],
  ] as const)('explains the seller country VAT to a customer abroad (VAT number: %s)', async (vatNumberStatus, hint) => {
    mocks.vat.mockReturnValue(
      vatAnswer({
        missing: [],
        country: 'HU',
        vatNumber: null,
        vatNumberStatus,
        vat: { treatment: 'domestic', rateBps: 2100, country: 'HU', rateCountry: 'NL' },
      }),
    );
    await openCheckout();

    expect(screen.getByText('VAT 21%')).toBeInTheDocument();
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it('asks for the billing details when they are missing, and asks the VAT again once saved', async () => {
    mocks.vat.mockReturnValue(
      vatAnswer({ missing: ['addressLine1'], country: null, vatNumber: null, vatNumberStatus: 'none', vat: null }),
    );
    const { user } = await openCheckout();

    expect(screen.getByText(en.settings.billing.notProvided)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: mollie.vatNeedsDetails }));
    const save = await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails });
    await user.click(save);

    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.refreshVat).toHaveBeenCalled());
    expect(mocks.changePlan).not.toHaveBeenCalled();
  });

  it('opens the billing details from the VAT number', async () => {
    const { user } = await openCheckout();

    await user.click(screen.getByRole('button', { name: en.common.actions.edit }));

    expect(await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails })).toBeInTheDocument();
  });

  it('charges no EU VAT outside the EU', async () => {
    mocks.vat.mockReturnValue(
      vatAnswer({
        missing: [],
        country: 'US',
        vatNumber: null,
        vatNumberStatus: 'none',
        vat: { treatment: 'outside_eu', rateBps: 0, country: 'US' },
      }),
    );
    await openCheckout();

    expect(screen.getByText(mollie.vatOutsideEu)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.common.actions.add })).toBeInTheDocument();
  });

  it('reads VAT as calculated at checkout when the VAT cannot be asked', async () => {
    mocks.vat.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    await openCheckout();

    expect(screen.getByText('sweep.settings.billing.checkout.calculatedAtCheckout')).toBeInTheDocument();
    expect(screen.getByText(`sweep.settings.billing.subtotal / sweep.settings.billing.month`)).toBeInTheDocument();
  });

  it('keeps tax for the checkout on Stripe', async () => {
    mocks.provider.mockReturnValue('stripe');
    await openCheckout();

    expect(screen.getByText('sweep.settings.billing.tax')).toBeInTheDocument();
    expect(screen.queryByText('VAT 21%')).not.toBeInTheDocument();
    expect(mocks.vat).not.toHaveBeenCalled();
  });

  it('says the VAT is being checked while VIES is asked', async () => {
    mocks.vat.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    await openCheckout();
    expect(screen.getByText(mollie.vatChecking)).toBeInTheDocument();
  });

  it('lists Free as the current plan of a workspace still on it', async () => {
    render(<BillingSettingsSection />);
    await screen.findAllByRole('button', { name: UPGRADE });

    // Its card and its column in the comparison table.
    expect(screen.getAllByRole('heading', { name: 'Free' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'settings.billing.currentPlan' })[0]).toBeDisabled();
  });

  it('does not offer Free to a workspace on another plan', async () => {
    mocks.get.mockResolvedValue({
      data: {
        plans: PLANS,
        subscription: { ...SUBSCRIPTION, planId: 'plan_business', planName: 'Business', pricePerCycle: 5800 },
        partnerManaged: null,
      },
    });
    render(<BillingSettingsSection />);
    await screen.findAllByRole('button', { name: 'settings.billing.currentPlan' });

    expect(screen.getAllByRole('heading', { name: 'Business' })).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'Free' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'sweep.settings.billing.downgrade' })).not.toBeInTheDocument();
  });

  it.each([
    ['names the subscription', { ...SUBSCRIPTION, planId: 'plan_business', planName: 'Business', pricePerCycle: 5800 }],
    ['names none', null],
  ])('keeps Free out when the plans load again after a failure and %s', async (_, subscription) => {
    mocks.get
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { plans: PLANS, subscription, partnerManaged: null } });
    render(<BillingSettingsSection />);

    // Its card and its column in the comparison table.
    expect(await screen.findAllByRole('heading', { name: 'Business' })).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'Free' })).not.toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it('does not show the excluding-VAT note on Stripe', async () => {
    mocks.provider.mockReturnValue('stripe');
    render(<BillingSettingsSection />);
    await screen.findAllByRole('button', { name: UPGRADE });
    expect(screen.queryByText(mollie.excludingVat)).not.toBeInTheDocument();
  });

  it('compares the plans by what each one includes', async () => {
    mocks.get.mockResolvedValue({
      data: {
        plans: [PLANS[0], { ...PLANS[1], apps: ['weldmail'], includedCreditsPerSeat: 1000, sso: true }],
        subscription: SUBSCRIPTION,
        partnerManaged: null,
      },
    });
    render(<BillingSettingsSection />);

    const row = (await screen.findByText('WeldCRM')).parentElement!;
    const cells = within(row).getAllByRole('img');
    expect(cells.map((cell) => cell.getAttribute('aria-label'))).toEqual(['Included', 'Not included']);
    expect(screen.getByText('1,000')).toBeInTheDocument();
    expect(screen.queryByText('WeldReach')).not.toBeInTheDocument();
  });

  it('names the installed apps a plan locks, and stops unless the person goes ahead', async () => {
    mocks.post.mockResolvedValue({ data: { canDowngrade: true, blockers: [], lockedApps: ['weldcrm', 'weldbooks'] } });
    mocks.changePlan.mockResolvedValue({ success: true, url: 'https://www.mollie.com/checkout/x' });
    const { user, confirm } = await openCheckout();
    const copy = en.settings.lockedApps;

    await user.click(confirm);
    expect(await screen.findByText(/WeldCRM and WeldBooks/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText(/WeldCRM and WeldBooks/)).not.toBeInTheDocument());
    expect(mocks.changePlan).not.toHaveBeenCalled();

    await user.click(await screen.findByRole('button', { name: CONTINUE }));
    await user.click(await screen.findByRole('button', { name: copy.confirm }));
    await waitFor(() => expect(mocks.changePlan).toHaveBeenCalledTimes(1));
  });

  it('waits until the phone numbers a plan leaves out are released', async () => {
    mocks.post.mockResolvedValue({
      data: { canDowngrade: false, blockers: [], lockedApps: ['weldcall'], numbersToRelease: ['+31200000001'] },
    });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    expect(await screen.findByText(/does not include WeldCall\. Release \+31200000001 first/)).toBeInTheDocument();
    expect(mocks.changePlan).not.toHaveBeenCalled();
  });

  it('goes to the hosted Mollie checkout', async () => {
    mocks.changePlan.mockResolvedValue({ success: true, url: 'https://www.mollie.com/checkout/x' });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/x'));
    expect(mocks.changePlan).toHaveBeenCalledWith({ planId: 'plan_business', seats: 2, cycle: 'monthly' });
  });

  it('announces a change that waits for the period end', async () => {
    mocks.changePlan.mockResolvedValue({ success: true, scheduled: true, effectiveAt: '2026-12-14T10:00:00Z' });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(mollie.planScheduled.replace('{date}', '14th Dec 2026')),
    );
    // The page reloads the plans after a change.
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
  });

  it('confirms a change that applies now', async () => {
    mocks.changePlan.mockResolvedValue({ success: true });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('sweep.settings.billing.toasts.planChanged'),
    );
  });

  it('shows the error when the change is refused', async () => {
    mocks.changePlan.mockResolvedValue({ success: false });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    expect(await screen.findByText('sweep.settings.billing.errors.changePlanFailed')).toBeInTheDocument();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('shows the message of an unexpected failure', async () => {
    mocks.changePlan.mockRejectedValue(new Error('Mollie is down'));
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    expect(await screen.findByText('Mollie is down')).toBeInTheDocument();
  });

  it('asks for billing details first and retries the checkout once they are saved', async () => {
    mocks.changePlan
      .mockRejectedValueOnce(
        new ApiError('Billing details required', 400, {
          error: { code: 'BILLING_DETAILS_REQUIRED', message: 'Billing details required' },
        }),
      )
      .mockResolvedValueOnce({ success: true, url: 'https://www.mollie.com/checkout/retry' });
    const { user, confirm } = await openCheckout();

    await user.click(confirm);

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(mollie.billingDetailsRequired));
    const save = await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails });
    expect(mocks.changePlan).toHaveBeenCalledTimes(1);

    await user.click(save);

    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.changePlan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/retry'));
  });

  it('drops the checkout when the billing details dialog is closed unsaved', async () => {
    mocks.changePlan.mockRejectedValue(
      new ApiError('Billing details required', 400, { error: { code: 'BILLING_DETAILS_REQUIRED' } }),
    );
    const { user, confirm } = await openCheckout();

    await user.click(confirm);
    await screen.findByRole('button', { name: en.settings.billing.updateBillingDetails });
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: en.settings.billing.updateBillingDetails })).not.toBeInTheDocument(),
    );
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.changePlan).toHaveBeenCalledTimes(1);
  });

  describe('one price including VAT', () => {
    const FAMILY = plan({
      id: 'plan_family',
      name: 'Family',
      slug: 'family',
      displayOrder: 1,
      monthlyPrice: 2400,
      yearlyPrice: 24000,
      maxMembers: 6,
      isPerSeatPricing: false,
      flatPrice: true,
      priceIncludesVat: true,
      audience: 'personal',
    });
    const planPrice = en.settings.billing.planPrice;

    beforeEach(() => {
      mocks.get.mockResolvedValue({ data: { plans: [FAMILY], subscription: null, partnerManaged: null } });
    });

    async function openFamily() {
      const user = userEvent.setup();
      render(<BillingSettingsSection />);
      const [start] = await screen.findAllByRole('button', { name: 'sweep.settings.billing.getStarted' });
      expect(screen.getByText('Per month incl. VAT')).toBeInTheDocument();
      expect(screen.getByText(planPrice.includingVat)).toBeInTheDocument();
      expect(screen.queryByText(mollie.excludingVat)).not.toBeInTheDocument();
      await user.click(start);
      return { user, confirm: await screen.findByRole('button', { name: CONTINUE }) };
    }

    it('has no seats to choose, and shows the VAT as part of the price', async () => {
      const { user, confirm } = await openFamily();
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Up to 6 people for one price')).toBeInTheDocument();
      expect(within(dialog).queryByText('sweep.settings.billing.seats')).not.toBeInTheDocument();
      expect(within(dialog).getByRole('combobox')).toHaveTextContent('Monthly - €24 / month');
      expect(within(dialog).getByText('VAT 21% included in the price')).toBeInTheDocument();
      expect(within(dialog).getByText('€4.17')).toBeInTheDocument();
      // The plan, the subtotal and the total are all €24: nothing is added.
      expect(within(dialog).getAllByText('€24')).toHaveLength(3);

      mocks.changePlan.mockResolvedValue({ success: true, url: 'https://www.mollie.com/checkout/f' });
      await user.click(confirm);
      await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/f'));
      expect(mocks.changePlan).toHaveBeenCalledWith({ planId: 'plan_family', seats: 1, cycle: 'monthly' });
    });

    it('costs the same where no VAT is due', async () => {
      mocks.vat.mockReturnValue(
        vatAnswer({
          missing: [],
          country: 'US',
          vatNumber: null,
          vatNumberStatus: 'none',
          vat: { treatment: 'outside_eu', rateBps: 0, country: 'US' },
        }),
      );
      await openFamily();
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('€0')).toBeInTheDocument();
      expect(within(dialog).getAllByText('€24')).toHaveLength(3);
    });
  });
});
