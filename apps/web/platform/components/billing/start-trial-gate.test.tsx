import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  plans: vi.fn(),
  startTrial: vi.fn(),
  startFree: vi.fn(),
  sendFreeCode: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  saveSettings: vi.fn(),
  vat: vi.fn(),
  settings: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: mocks.toastInfo, error: mocks.toastError } }));
vi.mock('@/lib/auth', () => ({
  useOrganization: () => ({ organization: { name: 'Acme' } }),
  useUser: () => ({ user: { firstName: 'Alex', lastName: 'Morgan', primaryEmailAddress: { emailAddress: 'owner@acme.test' } } }),
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useBillingPlans: () => mocks.plans(),
  useBillingVat: (enabled: boolean, question: unknown) => mocks.vat(enabled, question),
  useStartFreePlan: () => ({ mutateAsync: mocks.startFree, isPending: false, isSuccess: false }),
  useSendFreeCode: () => ({ mutateAsync: mocks.sendFreeCode, isPending: false }),
  useStartTrial: () => ({ mutateAsync: mocks.startTrial, isPending: false, isSuccess: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({ data: { data: mocks.settings() } }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: mocks.saveSettings, isPending: false }),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import type { BillingSubscriptionResponse } from '@/lib/api/domains/billing';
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

/** Complete billing details, as saved. */
const SAVED_DETAILS = {
  email: 'billing@acme.test',
  legalName: 'Acme B.V.',
  addressLine1: 'Keizersgracht 100',
  city: 'Amsterdam',
  postalCode: '1015 AA',
  country: 'NL',
};

/** `GET /billing/vat` for complete Dutch billing details: 21%. */
const DUTCH_VAT = {
  missing: [],
  country: 'NL',
  vatNumber: null,
  vatNumberStatus: 'none',
  vat: { treatment: 'domestic', rateBps: 2100, country: 'NL' },
};

/** What `useBillingVat` returns once `data` has arrived. */
const vatAnswer = (data: unknown) => ({ data, isLoading: false, isFetching: false, isPlaceholderData: false });

function renderGate(
  view: 'choose' | 'ask-owner' | 'starting' | 'slow' | 'failed' = 'choose',
  audience: string | null = null,
  more: Partial<BillingSubscriptionResponse> = {},
) {
  const onTryAgain = vi.fn();
  const onCheckAgain = vi.fn();
  render(
    <StartTrialGate
      view={view}
      subscription={{ ...SUBSCRIPTION, audience, ...more }}
      onTryAgain={onTryAgain}
      onCheckAgain={onCheckAgain}
    />,
  );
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
    mocks.vat.mockReturnValue(vatAnswer(DUTCH_VAT));
    mocks.settings.mockReturnValue(SAVED_DETAILS);
    vi.stubGlobal('location', { href: 'https://app.test/', search: '' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers Starter and Business with Business preselected, never Free', () => {
    renderGate();
    expect(screen.getByRole('heading', { name: '14 days free' })).toBeInTheDocument();
    expect(screen.getByText('Free trial for Acme')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Free/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Starter/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /Business/ })).toBeChecked();
    expect(screen.getByLabelText('Seats')).toHaveValue(3);
  });

  it('says nothing is paid today, what is charged when, and when the workspace is deleted', () => {
    renderGate();
    expect(screen.getByRole('radio', { name: /^Card/ })).toBeChecked();
    expect(screen.getByText('Then €105.27 per month.')).toBeInTheDocument();
    expect(screen.getByText(/^Cancel anytime before /)).toBeInTheDocument();
    expect(screen.getByText('Due today').nextElementSibling).toHaveTextContent('€0.00');
    expect(screen.getByText('14-day free trial')).toBeInTheDocument();
    expect(screen.getByText('First payment, €105.27')).toBeInTheDocument();
    expect(screen.getByText(/this workspace is deleted on/)).toBeInTheDocument();
  });

  it('itemises the monthly bill after the trial: seats, VAT and the total', () => {
    renderGate();
    expect(screen.getByText('€87.00').previousElementSibling).toHaveTextContent('Business · 3 seats × €29.00');
    expect(screen.getByText('VAT 21%').nextElementSibling).toHaveTextContent('€18.27');
    expect(screen.getByText('Total per month').nextElementSibling).toHaveTextContent('€105.27');
    // Home-country VAT needs no note.
    expect(screen.queryByText(/VAT of/)).not.toBeInTheDocument();
  });

  it('totals without VAT until a country is chosen, and asks nothing yet', () => {
    mocks.settings.mockReturnValue({});
    mocks.vat.mockReturnValue({ data: undefined, isLoading: false, isFetching: false, isPlaceholderData: false });
    renderGate();
    expect(screen.getByText('VAT').nextElementSibling).toHaveTextContent('From your billing details');
    expect(screen.getByText('Per month, excl. VAT').nextElementSibling).toHaveTextContent('€87.00');
    expect(screen.getByText('Then €87 + VAT per month.')).toBeInTheDocument();
    expect(screen.getByText('First payment, €87 + VAT')).toBeInTheDocument();
    expect(mocks.vat).toHaveBeenLastCalledWith(false, null);
  });

  it('asks for the VAT of the country and VAT number as they are typed, never of half a number', async () => {
    mocks.vat.mockImplementation((_enabled: boolean, question: { vatNumber: string } | null) =>
      vatAnswer(question?.vatNumber ? { ...DUTCH_VAT, vatNumber: question.vatNumber, vatNumberStatus: 'valid' } : DUTCH_VAT),
    );
    const user = userEvent.setup();
    renderGate();
    expect(mocks.vat).toHaveBeenCalledWith(true, { country: 'NL', vatNumber: '' });

    await user.type(screen.getByLabelText(/^VAT number/), 'NL123456789B01');
    await waitFor(() => expect(mocks.vat).toHaveBeenLastCalledWith(true, { country: 'NL', vatNumber: 'NL123456789B01' }));
    const asked = mocks.vat.mock.calls.map(([, question]) => (question as { vatNumber: string } | null)?.vatNumber);
    expect(asked.every((number) => number === '' || number === 'NL123456789B01')).toBe(true);
    expect(screen.getByText('VAT 21%').nextElementSibling).toHaveTextContent('€18.27');
  });

  it('ignores an answer about other billing details than the ones in the form', () => {
    // A server that doesn't know the question answers for what is saved.
    mocks.vat.mockReturnValue(
      vatAnswer({ ...DUTCH_VAT, country: 'BE', vat: { treatment: 'oss', rateBps: 2100, country: 'BE' } }),
    );
    renderGate();
    expect(screen.getByText('VAT').nextElementSibling).toHaveTextContent('From your billing details');
    expect(screen.getByText('Per month, excl. VAT')).toBeInTheDocument();
  });

  it('names the country whose VAT a customer abroad pays', () => {
    mocks.settings.mockReturnValue({ ...SAVED_DETAILS, country: 'HU', vatNumber: '' });
    mocks.vat.mockReturnValue(
      vatAnswer({
        ...DUTCH_VAT,
        country: 'HU',
        vatNumber: null,
        vatNumberStatus: 'none',
        vat: { treatment: 'domestic', rateBps: 2100, country: 'HU', rateCountry: 'NL' },
      }),
    );
    renderGate();
    expect(screen.getByText('VAT 21%')).toBeInTheDocument();
    expect(screen.getByText('VAT of Netherlands.')).toBeInTheDocument();
  });

  it('explains a reverse-charged VAT of 0%', () => {
    mocks.settings.mockReturnValue({ ...SAVED_DETAILS, country: 'BE', vatNumber: 'BE0123456789' });
    mocks.vat.mockReturnValue(
      vatAnswer({
        ...DUTCH_VAT,
        country: 'BE',
        vatNumber: 'BE0123456789',
        vatNumberStatus: 'valid',
        vat: { treatment: 'reverse_charge', rateBps: 0, country: 'BE' },
      }),
    );
    renderGate();
    expect(screen.getByText('VAT 0%').nextElementSibling).toHaveTextContent('€0.00');
    expect(screen.getByText('Reverse charge: you account for the VAT in Belgium.')).toBeInTheDocument();
    expect(screen.getByText('Total per month').nextElementSibling).toHaveTextContent('€87.00');
  });

  it('shows the trial as a timeline: today, the reminder a week before the end, the first payment', () => {
    renderGate();
    const steps = within(screen.getByRole('list', { name: 'How your trial works' })).getAllByRole('listitem');
    expect(steps.map((step) => step.querySelector('p')?.textContent)).toEqual([
      'Trial starts',
      'Reminder email',
      'First payment, €105.27',
    ]);
  });

  it('changes the seats with the stepper, and the charge follows', async () => {
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('button', { name: 'Increase' }));
    expect(screen.getByLabelText('Seats')).toHaveValue(4);
    expect(screen.getByText('€116.00').previousElementSibling).toHaveTextContent('Business · 4 seats × €29.00');
    expect(screen.getByText('Total per month').nextElementSibling).toHaveTextContent('€140.36');
    expect(screen.getByText('First payment, €140.36')).toBeInTheDocument();
    expect(screen.getByText('Then €140.36 per month.')).toBeInTheDocument();
  });

  describe('past the plan\'s seat limit', () => {
    beforeEach(() => {
      mocks.plans.mockReturnValue({
        isLoading: false,
        isError: false,
        data: {
          plans: [{ ...plan('starter', 'Starter', 1200, 1), maxMembers: 3 }, plan('business', 'Business', 2900, 2)],
        },
      });
    });

    it('says so above the seats when + is pressed at the maximum, and switches to a plan with room', async () => {
      const user = userEvent.setup();
      renderGate();
      await user.click(screen.getByRole('radio', { name: /Starter/ }));
      const increase = screen.getByRole('button', { name: 'Increase' });
      expect(increase).toHaveAttribute('aria-disabled', 'true');

      await user.click(increase);
      const message = screen.getByRole('dialog', { name: 'Starter includes up to 3 seats' });
      expect(within(message).getByText(/^Business has no seat limit, from €29/)).toBeInTheDocument();
      expect(screen.getByLabelText('Seats')).toHaveValue(3);
      expect(increase).toHaveFocus();

      await user.click(within(message).getByRole('button', { name: 'Switch to Business' }));
      expect(screen.getByRole('radio', { name: /Business/ })).toBeChecked();
      expect(screen.getByLabelText('Seats')).toHaveValue(4);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('says so while more seats are typed than the plan has', async () => {
      const user = userEvent.setup();
      renderGate();
      await user.click(screen.getByRole('radio', { name: /Starter/ }));
      await user.clear(screen.getByLabelText('Seats'));
      await user.type(screen.getByLabelText('Seats'), '7');

      expect(screen.getByRole('dialog', { name: 'Starter includes up to 3 seats' })).toBeInTheDocument();
      expect(screen.getByLabelText('Seats')).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Switch to Business' }));
      expect(screen.getByLabelText('Seats')).toHaveValue(7);
    });
  });

  it('names the payment methods a trial starts with', () => {
    renderGate();
    expect(screen.getByText(/^Card, iDEAL or Bancontact,/)).toBeInTheDocument();
  });

  it('starts the trial with the chosen plan, seats and cycle and redirects to Mollie', async () => {
    mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('radio', { name: /Starter/ }));
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/card'));
    expect(mocks.startTrial).toHaveBeenCalledWith({ planId: 'plan_starter', seats: 3, cycle: 'monthly', method: 'card' });
  });

  it('shows the €0.02 due today for iDEAL or Bancontact, and starts the trial with it', async () => {
    mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/ideal' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('radio', { name: /iDEAL or Bancontact €0\.02 today, taken off your first payment/ }));
    expect(screen.getByText('Due today').nextElementSibling).toHaveTextContent('€0.02');
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));
    await waitFor(() => expect(mocks.startTrial).toHaveBeenCalledWith(expect.objectContaining({ method: 'bank' })));
  });

  it('sits below dialogs, so the step-up and usage dialogs open over it', () => {
    renderGate();
    // Dialogs (and their overlay) are z-50: a gate above that hides them.
    const layer = /(?:^|\s)z-(\d+)(?:\s|$)/.exec(screen.getByRole('main').className);
    expect(layer).not.toBeNull();
    expect(Number(layer?.[1])).toBeLessThan(50);
  });

  it('fills the billing email and company from the account and the workspace', () => {
    mocks.settings.mockReturnValue({ country: 'NL' });
    renderGate();
    expect(screen.getByLabelText('Billing email')).toHaveValue('owner@acme.test');
    expect(screen.getByLabelText('Company name')).toHaveValue('Acme');
  });

  it('asks a private person for their own name, not a company or VAT number', async () => {
    mocks.settings.mockReturnValue({ country: 'NL' });
    const user = userEvent.setup();
    renderGate('choose', 'personal');

    const name = screen.getByLabelText('Name');
    expect(name).toHaveValue('Alex Morgan');
    expect(name).toHaveAttribute('autocomplete', 'name');
    expect(screen.queryByLabelText('Company name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/VAT number/)).not.toBeInTheDocument();

    await user.clear(name);
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));
    expect(await screen.findByText(en.settings.billing.trialGate.nameRequired)).toBeInTheDocument();
    expect(mocks.startTrial).not.toHaveBeenCalled();
  });

  it('starts nothing while the billing details are incomplete, and marks what is missing', async () => {
    mocks.settings.mockReturnValue({ country: 'NL' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    const v = en.settings.generalSettings.validation;
    expect(await screen.findByText(v.addressRequired)).toBeInTheDocument();
    expect(screen.getByText(v.postalCodeRequired)).toBeInTheDocument();
    expect(screen.getByText(v.cityRequired)).toBeInTheDocument();
    expect(screen.getByLabelText('Address')).toHaveFocus();
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.startTrial).not.toHaveBeenCalled();
  });

  it('saves the billing details from the same form, then starts the trial', async () => {
    mocks.settings.mockReturnValue({ country: 'NL' });
    mocks.saveSettings.mockResolvedValue({ data: {} });
    mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
    const user = userEvent.setup();
    renderGate();
    await user.type(screen.getByLabelText('Address'), 'Keizersgracht 100');
    await user.type(screen.getByLabelText('Postal code'), '1015 AA');
    await user.type(screen.getByLabelText('City'), 'Amsterdam');
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    await waitFor(() => expect(window.location.href).toBe('https://www.mollie.com/checkout/card'));
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'owner@acme.test',
        legalName: 'Acme',
        addressLine1: 'Keizersgracht 100',
        postalCode: '1015 AA',
        city: 'Amsterdam',
        country: 'NL',
      }),
    );
    expect(mocks.startTrial).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings.mock.invocationCallOrder[0]).toBeLessThan(mocks.startTrial.mock.invocationCallOrder[0]);
  });

  it('does not save billing details that did not change', async () => {
    mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    await waitFor(() => expect(mocks.startTrial).toHaveBeenCalledTimes(1));
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });

  it('marks the fields the server still misses', async () => {
    mocks.startTrial.mockRejectedValue(
      new ApiError('Billing details required', 400, {
        error: { code: 'BILLING_DETAILS_REQUIRED', message: 'Billing details required', details: { missing: ['postalCode'] } },
      }),
    );
    const user = userEvent.setup();
    renderGate();
    await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));

    expect(await screen.findByText(en.settings.generalSettings.validation.postalCodeRequired)).toBeInTheDocument();
    expect(mocks.toastError).toHaveBeenCalledWith(en.settings.billing.mollie.billingDetailsRequired);
    expect(window.location.href).toBe('https://app.test/');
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

  describe('starting on Free', () => {
    const personalPlans = () =>
      mocks.plans.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { plans: [plan('personal-free', 'Free', 0, 0), plan('personal-plus', 'Plus', 500, 1)] },
      });

    it('starts a private person on Free without billing details or a payment method', async () => {
      personalPlans();
      mocks.settings.mockReturnValue({});
      mocks.startFree.mockResolvedValue({ planId: 'plan_personal-free' });
      renderGate('choose', 'personal');
      const button = screen.getByRole('button', { name: 'Continue with Free' });
      expect(button).toHaveAccessibleDescription(/no payment method/);
      expect(screen.getByText(/If you don't choose a plan, this workspace is deleted on/)).toBeInTheDocument();

      await userEvent.click(button);
      expect(mocks.startFree).toHaveBeenCalledOnce();
      expect(mocks.startTrial).not.toHaveBeenCalled();
      expect(mocks.saveSettings).not.toHaveBeenCalled();
    });

    it('says why when the person already has a Free workspace', async () => {
      personalPlans();
      const message = 'You already have a workspace on the Free plan. Choose another plan for this one.';
      mocks.startFree.mockRejectedValue(new ApiError(message, 409, 'FREE_ALREADY_USED'));
      renderGate('choose', 'personal');
      await userEvent.click(screen.getByRole('button', { name: 'Continue with Free' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
    });

    it('asks somebody with an address of ours for a texted code first', async () => {
      mocks.plans.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { plans: [plan('personal-free', 'Free', 0, 0), plan('personal-plus', 'Plus', 500, 1)], freePhone: { countries: ['NL', 'BE'] } },
      });
      mocks.sendFreeCode.mockResolvedValue(undefined);
      mocks.startFree
        .mockRejectedValueOnce(new ApiError("That code isn't right. Check the message and try again.", 400, 'FREE_PHONE_CODE_WRONG'))
        .mockResolvedValue({ planId: 'plan_personal-free' });
      renderGate('choose', 'personal');
      await userEvent.click(screen.getByRole('button', { name: 'Continue with Free' }));
      expect(mocks.startFree).not.toHaveBeenCalled();

      const dialog = await screen.findByRole('dialog', { name: 'Confirm your mobile number' });
      await userEvent.selectOptions(within(dialog).getByLabelText('Country'), 'BE');
      await userEvent.type(within(dialog).getByLabelText('Mobile number'), '0470 12 34 56');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Text me a code' }));
      expect(mocks.sendFreeCode).toHaveBeenCalledWith({ number: '0470 12 34 56', country: 'BE' });

      const code = await within(dialog).findByLabelText('Code');
      expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      await userEvent.type(code, '111111{Enter}');
      expect(await within(dialog).findByText(/That code isn't right/)).toBeInTheDocument();
      expect(code).toBeInvalid();
      await userEvent.clear(code);
      await userEvent.type(code, '123456{Enter}');
      expect(mocks.startFree).toHaveBeenLastCalledWith('123456');

      await userEvent.click(within(dialog).getByRole('button', { name: 'Send a new code' }));
      expect(mocks.sendFreeCode).toHaveBeenCalledTimes(2);
      expect(await within(dialog).findByText(/The one before no longer works/)).toBeInTheDocument();
      expect(mocks.startTrial).not.toHaveBeenCalled();
    });

    it('is not offered to a company, nor while the plan is not listed', () => {
      renderGate();
      expect(screen.queryByRole('button', { name: 'Continue with Free' })).not.toBeInTheDocument();
      renderGate('choose', 'personal');
      expect(screen.queryByRole('button', { name: 'Continue with Free' })).not.toBeInTheDocument();
    });
  });

  describe('one price including VAT', () => {
    beforeEach(() => {
      const terms = { flatPrice: true, priceIncludesVat: true, isPerSeatPricing: false, audience: 'personal' };
      mocks.plans.mockReturnValue({
        isLoading: false,
        isError: false,
        data: {
          plans: [
            { ...plan('personal', 'Personal', 900, 1), ...terms, maxMembers: 1 },
            { ...plan('family', 'Family', 2400, 2), ...terms, yearlyPrice: 24000, maxMembers: 6 },
          ],
        },
      });
    });

    it('asks for no seats and takes the VAT out of the price', async () => {
      mocks.startTrial.mockResolvedValue({ url: 'https://www.mollie.com/checkout/card' });
      const user = userEvent.setup();
      renderGate();
      await user.click(screen.getByRole('radio', { name: /Family/ }));

      expect(screen.getByRole('radio', { name: /Family/ }).closest('label')).toHaveTextContent('€24 / month incl. VAT');
      expect(screen.queryByLabelText('Seats')).not.toBeInTheDocument();
      expect(screen.getByText('Then €24 per month.')).toBeInTheDocument();
      expect(screen.getByText('VAT 21% included in the price').nextElementSibling).toHaveTextContent('€4.17');
      expect(screen.getByText('Total per month').nextElementSibling).toHaveTextContent('€24.00');

      await user.click(screen.getByRole('button', { name: 'Start 14-day free trial' }));
      await waitFor(() => expect(mocks.startTrial).toHaveBeenCalledWith({ planId: 'plan_family', seats: 1, cycle: 'monthly', method: 'card' }));
    });

    it('has a private person order with a button that mentions paying, from the first payment on', async () => {
      const user = userEvent.setup();
      renderGate('choose', 'personal', {
        consumer: {
          order: { withdrawUntil: '2027-01-07T11:00:00Z', trialEndsAt: '2027-01-08T07:00:00Z' },
          withdraw: null,
          endNow: null,
        },
      });

      expect(screen.getByRole('heading', { name: 'Free until Jan 8' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Order and pay €9 a month from Jan 8' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /free trial/ })).not.toBeInTheDocument();
      expect(screen.getByText(/We then charge €9 to your payment method/)).toBeInTheDocument();
      expect(screen.getByText(/withdraw from the contract without giving a reason until the end of Jan 7, 2027/)).toBeInTheDocument();
      expect(screen.queryByText(/14.day/i)).not.toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: /Family/ }));
      await user.click(screen.getByRole('radio', { name: /^Yearly/ }));
      expect(screen.getByRole('button', { name: 'Order and pay €240 a year from Jan 8' })).toBeInTheDocument();
      expect(screen.getByText(/after that you can stop on any day/)).toBeInTheDocument();
    });

    it('never says VAT comes on top, also before the country is known', () => {
      mocks.settings.mockReturnValue({});
      mocks.vat.mockReturnValue({ data: undefined, isLoading: false, isFetching: false, isPlaceholderData: false });
      renderGate();
      expect(screen.getByText('Then €9 per month.')).toBeInTheDocument();
      expect(screen.getByText('Total per month').nextElementSibling).toHaveTextContent('€9.00');
      expect(screen.queryByText(/\+ VAT|excl\. VAT/)).not.toBeInTheDocument();
    });
  });
});
