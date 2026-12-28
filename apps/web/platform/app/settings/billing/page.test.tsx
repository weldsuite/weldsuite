import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  updateSettings: vi.fn(),
  get: vi.fn(),
  invoiceClick: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  subscription: vi.fn(),
  subscriptionFailed: vi.fn(),
  refetch: vi.fn(),
  updateSeats: vi.fn(),
  cancel: vi.fn(),
  withdraw: vi.fn(),
  endNow: vi.fn(),
}));

// Stable references: the page memoizes on them and the details dialog resets on change.
const fixtures = vi.hoisted(() => ({
  subscription: {
    id: 'sub_1',
    status: 'active',
    planSlug: 'pro',
    planName: 'Pro',
    cycle: 'monthly',
    cancelAtPeriodEnd: false,
    currentPeriodEnd: '2027-01-15T00:00:00.000Z',
  },
  invoices: {
    data: [
      {
        id: 'inv_1',
        number: 'INV-001',
        amount: 1210,
        currency: 'eur',
        status: 'paid',
        createdAt: '2026-10-01T00:00:00.000Z',
        pdfUrl: '/api/billing/invoices/inv_1/document',
      },
    ],
  },
  limits: { data: { planName: 'Pro', currentUsage: { memberCount: 2, creditsBalance: 40 }, maxMembers: 5 } },
  balance: { data: { currentBalance: 40, isLow: false } },
  settings: {
    data: {
      email: 'billing@acme.nl',
      legalName: 'Acme B.V.',
      addressLine1: 'Keizersgracht 100',
      country: 'NL',
      city: 'Amsterdam',
      postalCode: '1015 AA',
    },
  },
}));

vi.mock('@/lib/edition', () => ({
  isFeatureAvailable: () => true,
  billingProvider: () => 'mollie',
}));
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError, info: mocks.toastInfo },
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSubscription: () =>
    mocks.subscriptionFailed()
      ? { data: undefined, isLoading: false, isError: true, refetch: mocks.refetch }
      : { data: mocks.subscription() ?? fixtures.subscription, isLoading: false },
  useInvoices: () => ({ data: fixtures.invoices, isLoading: false }),
  usePlanLimits: () => ({ data: fixtures.limits, isLoading: false }),
  usePhoneSubscription: () => ({ data: undefined }),
  useCancelSubscription: () => ({ mutateAsync: mocks.cancel }),
  useWithdrawFromPlan: () => ({ mutateAsync: mocks.withdraw, isPending: false }),
  useEndPlanNow: () => ({ mutateAsync: mocks.endNow, isPending: false }),
  useUpdateExtras: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReactivateSubscription: () => ({ mutateAsync: vi.fn() }),
  useCreditsBalance: () => ({ data: fixtures.balance, isLoading: false }),
  useBuyCredits: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  useSeatPrice: () => ({ data: { amount: 1200, currency: 'EUR', interval: 'month' } }),
  useUpdateSeats: () => ({ mutateAsync: mocks.updateSeats, isPending: false }),
  // Auto top-up has its own tests (auto-top-up-settings.test.tsx); not offered here.
  useAutoTopUp: () => ({ data: undefined }),
  useUpdateAutoTopUp: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({ data: fixtures.settings }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: mocks.updateSettings, isPending: false }),
}));
vi.mock('@/hooks/queries/use-partner-queries', () => ({
  useManagedBilling: () => ({ data: null, isLoading: false }),
}));
vi.mock('@/hooks/use-invoice-document', () => ({ useInvoiceLinkClick: () => mocks.invoiceClick }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get }) }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('./payment-methods-section', () => ({ PaymentMethodsSection: () => <div>payment methods</div> }));
vi.mock('@/components/access-denied-empty-state', () => ({ AccessDeniedEmptyState: () => <p>access denied</p> }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import BillingSettingsPage from './page';

const ts = en.settings.billing;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BillingSettingsPage />
    </QueryClientProvider>,
  );
}

async function openBuyDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: ts.creditsWallet.topUp }));
  expect(await screen.findByRole('dialog', { name: ts.creditsWallet.buyCredits })).toBeInTheDocument();
}

/** The dialog's submit button, with its first preset: 1,000 credits for €10.00. */
const buyButton = () => screen.getByRole('button', { name: /for €10\.00$/ });

describe('BillingSettingsPage (Mollie edition)', () => {
  const location = { href: 'http://localhost/settings/billing', search: '', pathname: '/settings/billing' };

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.get.mockResolvedValue({ data: [] });
    mocks.updateSettings.mockResolvedValue({ data: {} });
    location.href = 'http://localhost/settings/billing';
    vi.stubGlobal('location', location);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says so when the subscription cannot be read, without drawing what asks again (TASK-860)', async () => {
    mocks.subscriptionFailed.mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('payment methods')).toBeNull();
    await user.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it('renders the Mollie subscription, invoices and credit balance', async () => {
    renderPage();

    expect(await screen.findByText(ts.title)).toBeInTheDocument();
    expect(screen.getByText('Pro')).toBeInTheDocument();
    expect(screen.getByText('INV-001')).toBeInTheDocument();
    expect(screen.getByText('payment methods')).toBeInTheDocument();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/billing/phone-numbers'));
    expect(mocks.get).toHaveBeenCalledWith('/billing/domains');
  });

  it('shows what the credits are worth and what the phone numbers cost a month', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/billing/phone-numbers'
            ? [{ id: 'vpn_1', phoneNumber: '+31201234567', numberType: 'local', countryCode: 'NL', monthlyPriceTokens: 310 }]
            : [],
      }),
    );
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('+31201234567')).toBeInTheDocument();
      expect(screen.getByText('€3.10')).toBeInTheDocument();
    });
    expect(screen.getByText(/^credits \(€[\d,.]+\)$/)).toBeInTheDocument();
  });

  it('names the type of a phone number, however the carrier writes it', async () => {
    const number = { countryCode: 'NL', monthlyPriceTokens: 310 };
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/billing/phone-numbers'
            ? [
                { ...number, id: 'vpn_1', phoneNumber: '+31201234567', numberType: 'toll_free' },
                { ...number, id: 'vpn_2', phoneNumber: '+31201234568', numberType: null },
              ]
            : [],
      }),
    );
    renderPage();

    const types = 'settings.phoneNumbers.newNumber.search.types';
    expect(await screen.findByRole('row', { name: /\+31201234567/ })).toHaveTextContent(`${types}.tollFree`);
    expect(screen.getByRole('row', { name: /\+31201234568/ })).toHaveTextContent(`${types}.local`);
  });

  it('shows a domain that ran out as expired, and warns for one that ends soon', async () => {
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/billing/domains'
            ? [
                { id: 'dom_1', fullDomain: 'ended.test', status: 'active', expiresAt: inDays(-3) },
                { id: 'dom_2', fullDomain: 'soon.test', status: 'active', expiresAt: inDays(10) },
                { id: 'dom_3', fullDomain: 'later.test', status: 'pending_transfer', expiresAt: inDays(300) },
              ]
            : [],
      }),
    );
    renderPage();

    const ended = await screen.findByRole('row', { name: /ended\.test/ });
    expect(ended).toHaveTextContent(ts.domainStatuses.expired);
    expect(ended).not.toHaveTextContent(ts.expiringDoon);
    const soon = screen.getByRole('row', { name: /soon\.test/ });
    expect(soon).toHaveTextContent(ts.domainStatuses.active);
    expect(soon).toHaveTextContent(ts.expiringDoon);
    const later = screen.getByRole('row', { name: /later\.test/ });
    expect(later).toHaveTextContent(ts.domainStatuses.pendingTransfer);
    expect(later).not.toHaveTextContent(ts.expiringDoon);
  });

  it('hands an invoice link click to the invoice document handler', async () => {
    const user = userEvent.setup();
    renderPage();

    const row = (await screen.findByText('INV-001')).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('link'));

    expect(mocks.invoiceClick).toHaveBeenCalledTimes(1);
    expect(mocks.invoiceClick.mock.calls[0][1]).toBe('/api/billing/invoices/inv_1/document');
  });

  it('shows the excluding-VAT note in the buy dialog and goes to the checkout url', async () => {
    mocks.mutateAsync.mockResolvedValue({ url: 'https://pay.mollie.test/checkout' });
    const user = userEvent.setup();
    renderPage();

    await screen.findByText(ts.title);
    await openBuyDialog(user);
    expect(screen.getByText(ts.mollie.excludingVat)).toBeInTheDocument();

    await user.click(buyButton());

    expect(mocks.mutateAsync).toHaveBeenCalledWith(1000);
    await waitFor(() => expect(location.href).toBe('https://pay.mollie.test/checkout'));
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('reports a failed purchase when no checkout url comes back', async () => {
    mocks.mutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage();

    await screen.findByText(ts.title);
    await openBuyDialog(user);
    await user.click(buyButton());

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(ts.creditsWallet.purchaseFailed));
  });

  it('reports a failed purchase on any other error', async () => {
    mocks.mutateAsync.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderPage();

    await screen.findByText(ts.title);
    await openBuyDialog(user);
    await user.click(buyButton());

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(ts.creditsWallet.purchaseFailed));
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('opens the billing details dialog when they are required, then retries the purchase after saving', async () => {
    mocks.mutateAsync
      .mockRejectedValueOnce(
        new ApiError('Billing details required', 400, {
          error: { code: 'BILLING_DETAILS_REQUIRED', message: 'Billing details required' },
        }),
      )
      .mockResolvedValueOnce({ url: 'https://pay.mollie.test/after-details' });
    const user = userEvent.setup();
    renderPage();

    await screen.findByText(ts.title);
    await openBuyDialog(user);
    await user.click(buyButton());

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(ts.mollie.billingDetailsRequired));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: ts.creditsWallet.buyCredits })).not.toBeInTheDocument(),
    );
    const detailsDialog = await screen.findByRole('dialog', { name: ts.updateBillingDetails });
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);

    await user.click(within(detailsDialog).getByRole('button', { name: ts.updateBillingDetails }));

    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2));
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith(1000);
    await waitFor(() => expect(location.href).toBe('https://pay.mollie.test/after-details'));
  });
});

describe('BillingSettingsPage seats', () => {
  /** A running Starter plan billed through Mollie: 2 seats at €12. Stable: the page memoizes on it. */
  const PAID = {
    id: 'ws_1',
    status: 'active',
    planId: 'plan_starter',
    planSlug: 'starter',
    planName: 'Starter',
    cycle: 'monthly',
    purchasedSeats: 2,
    usedSeats: 2,
    pricePerCycle: 2400,
    currency: 'EUR',
    provider: 'mollie',
    cancelAtPeriodEnd: false,
    currentPeriodEnd: '2026-12-19T10:34:09Z',
  };

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.get.mockResolvedValue({ data: [] });
    mocks.subscription.mockReturnValue(PAID);
    vi.stubGlobal('location', { href: 'http://localhost/settings/billing', search: '', pathname: '/settings/billing' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers to manage seats on a paid plan, and adds one', async () => {
    mocks.updateSeats.mockResolvedValue({ success: true, purchasedSeats: 3 });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('€12', { exact: false })).toBeInTheDocument();
    const [, plus] = within(dialog).getAllByRole('button').filter((b) => b.textContent === '');
    await user.click(plus);
    await user.click(within(dialog).getByRole('button', { name: 'sweep.settings.billing.updateSeats' }));

    await waitFor(() => expect(mocks.updateSeats).toHaveBeenCalledWith({ seats: 3 }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('sweep.settings.billing.toasts.seatsUpdated');
  });

  it('says when fewer seats take effect at the period end', async () => {
    mocks.updateSeats.mockResolvedValue({ success: true, purchasedSeats: 2, effectiveAt: '2026-12-19T10:34:09Z' });
    mocks.subscription.mockReturnValue({ ...PAID, purchasedSeats: 3 });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' }));
    const dialog = await screen.findByRole('dialog');
    const [minus] = within(dialog).getAllByRole('button').filter((b) => b.textContent === '');
    await user.click(minus);
    await user.click(within(dialog).getByRole('button', { name: 'sweep.settings.billing.updateSeats' }));

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(ts.mollie.seatsScheduled.replace('{date}', 'Dec 19, 2026')),
    );
  });

  it('offers to manage seats when staff made them free (a seat price of zero)', async () => {
    mocks.subscription.mockReturnValue({ ...PAID, pricePerCycle: 0 });
    renderPage();

    expect(await screen.findByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' })).toBeInTheDocument();
  });

  it('offers no seats on a flat price', async () => {
    mocks.subscription.mockReturnValue({ ...PAID, planName: 'Family', flatPrice: true, purchasedSeats: 1, usedSeats: 4 });
    renderPage();
    expect(await screen.findByRole('button', { name: en.settings.actions.upgrade })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' })).not.toBeInTheDocument();
    expect(screen.queryByText('4 / 1')).not.toBeInTheDocument();
  });

  it('offers an upgrade on Mollie when no paid period runs (a comp, a trial, a grace period)', async () => {
    const { pricePerCycle: _price, ...comp } = PAID;
    mocks.subscription.mockReturnValue(comp);
    renderPage();

    expect(await screen.findByText(ts.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' })).not.toBeInTheDocument();
  });

  it('offers an upgrade instead without a paid plan', async () => {
    mocks.subscription.mockReturnValue(undefined);
    renderPage();

    expect(await screen.findByText(ts.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'sweep.settings.billing.manageSeatsButton' })).not.toBeInTheDocument();
  });
});

describe("a private person's plan", () => {
  const tc = ts.consumer;
  const order = { withdrawUntil: '2027-01-07T11:00:00Z', trialEndsAt: '2027-01-08T07:00:00Z' };
  const personal = (consumer: object, more: object = {}) =>
    mocks.subscription.mockReturnValue({
      ...fixtures.subscription,
      planName: 'Family',
      provider: 'mollie',
      // What the server sends: Mollie has no Stripe subscription.
      stripeSubscriptionId: null,
      pricePerCycle: 1000,
      consumer: { order, withdraw: null, endNow: null, ...consumer },
      ...more,
    });

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.get.mockResolvedValue({ data: [] });
    mocks.cancel.mockResolvedValue({ success: true });
    mocks.withdraw.mockResolvedValue({ success: true, refund: 1000 });
    mocks.endNow.mockResolvedValue({ success: true, refund: 5000 });
  });

  it('cancels at the end of the period only once confirmed', async () => {
    personal({});
    const user = userEvent.setup();
    renderPage();
    const askToCancel = async () => {
      await user.click(screen.getByRole('button', { name: ts.cancelSubscription }));
      return screen.findByRole('dialog', { name: ts.cancelSubscription });
    };
    await askToCancel();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.cancel).not.toHaveBeenCalled();

    const dialog = await askToCancel();
    await user.click(within(dialog).getByRole('button', { name: ts.cancelSubscription }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce());
  });

  it('withdraws from the contract after a second step, apart from cancelling', async () => {
    personal({ withdraw: { until: order.withdrawUntil, refund: 1000, currency: 'EUR' } });
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText(/until the end of Jan 7, 2027/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: tc.withdrawButton }));
    const dialog = await screen.findByRole('alertdialog', { name: tc.withdrawConfirmTitle });
    expect(within(dialog).getByText(/You get €10 back/)).toBeInTheDocument();
    expect(mocks.withdraw).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: tc.withdrawConfirm }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(tc.withdrawDone));
    expect(mocks.withdraw).toHaveBeenCalledOnce();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('stops a yearly plan past its first year today, or at the end of the year', async () => {
    personal({ endNow: { refund: 5000, currency: 'EUR' } }, { cycle: 'yearly' });
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('button', { name: tc.withdrawButton })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: ts.cancelSubscription }));
    let dialog = await screen.findByRole('dialog', { name: tc.stopTitle });
    expect(within(dialog).getByText(/You get €50 back/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /Stop on/ }));
    await user.click(within(dialog).getByRole('button', { name: tc.stopConfirm }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce());
    expect(mocks.endNow).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: ts.cancelSubscription }));
    dialog = await screen.findByRole('dialog', { name: tc.stopTitle });
    await user.click(within(dialog).getByRole('radio', { name: /Stop today/ }));
    await user.click(within(dialog).getByRole('button', { name: tc.stopConfirm }));
    await waitFor(() => expect(mocks.endNow).toHaveBeenCalledOnce());
  });

  it('lists the extras of the plan', () => {
    personal(
      {},
      {
        extras: {
          currency: 'EUR',
          nextChargeAt: '2027-01-15T00:00:00Z',
          unavailable: null,
          items: [
            { kind: 'member', price: 200, max: 4, quantity: 0, scheduledQuantity: null, chargeNow: 100, lower: [] },
          ],
        },
      },
    );
    renderPage();
    const section = screen.getByRole('region', { name: ts.extras.title });
    expect(within(section).getByText(ts.extras.member)).toBeInTheDocument();
  });

  it('shows a business none of it', () => {
    renderPage();
    expect(screen.queryByText(ts.extras.title)).not.toBeInTheDocument();
    expect(screen.queryByText(tc.withdrawTitle)).not.toBeInTheDocument();
  });
});
