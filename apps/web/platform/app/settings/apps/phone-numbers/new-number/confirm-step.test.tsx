import type { AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AutoTopUpSettings } from '@weldsuite/app-api-client/schemas/credits';
import type { NumberBilling, NumberGroup } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

import { CREDITS_PAY } from '@/lib/telephony/number-billing';
import { ChargedNow, ConfirmStep, PayButton, PurchaseSummary, type ConfirmStepProps } from './confirm-step';

const t = en.settings.phoneNumbers.newNumber;

const GROUP: NumberGroup = {
  id: 'g1',
  skuId: 's1',
  numberType: 'local',
  areaName: 'Amsterdam',
  prefix: '20',
  features: ['voice'],
  monthlyPriceTokens: 250,
  firstChargeTokens: 120,
  registration: 'details',
  requirementId: 'r1',
  restrictionMessage: null,
};

/** A workspace whose plan is billed through Mollie: the number is a line on that bill. */
const PLAN: NumberBilling = {
  payer: 'plan',
  hasPaymentMethod: true,
  pastDue: false,
  renewsAt: '2027-01-14T10:00:00.000Z',
};
const PLAN_REQUIRED: NumberBilling = { ...PLAN, payer: 'plan_required', hasPaymentMethod: false, renewsAt: null };

function props(overrides: Partial<ConfirmStepProps> = {}): ConfirmStepProps {
  return {
    group: GROUP,
    formId: 'confirm-form',
    serviceDescriptionRequired: false,
    values: { serviceDescription: '', displayName: '', autoTopUp: false },
    onValuesChange: vi.fn(),
    billing: CREDITS_PAY,
    refusal: null,
    boughtTokens: 500,
    autoTopUp: null,
    canTopUp: true,
    onTopUp: vi.fn(),
    insufficient: null,
    isPaying: false,
    onPay: vi.fn(),
    ...overrides,
  };
}

const PICKED = { id: 'n1', number: '31201234567', groupId: 'g1' };

/** The step with the purchase summary's pay button, which sends the step's form from outside it. */
function renderWithPay(p: ConfirmStepProps, canPay = true) {
  return render(
    <>
      <ConfirmStep {...p} />
      <PayButton
        formId={p.formId}
        isPaying={p.isPaying}
        canPay={canPay}
        firstCharge={p.group.firstChargeTokens}
        billing={p.billing}
      />
    </>,
  );
}

describe('PurchaseSummary', () => {
  it('lists what is bought, what it costs each month and the balance', () => {
    render(<PurchaseSummary group={GROUP} picked={PICKED} country="NL" billing={CREDITS_PAY} credits={800} boughtTokens={500} />);
    expect(screen.getByText('+31201234567')).toBeInTheDocument();
    expect(screen.getByText('Netherlands')).toBeInTheDocument();
    expect(screen.getByText('Local')).toBeInTheDocument();
    expect(screen.getByText('250 credits (€2.50)')).toBeInTheDocument();
    expect(screen.getByText(t.confirm.balanceRow)).toBeInTheDocument();
    expect(screen.getByText('500 credits (€5.00)')).toBeInTheDocument();
  });

  it('describes any number of the area when none was picked', () => {
    render(<PurchaseSummary group={GROUP} picked={null} country="NL" billing={CREDITS_PAY} credits={800} boughtTokens={500} />);
    expect(screen.getByText('You get a number in Amsterdam.')).toBeInTheDocument();
  });

  it('describes any number of the group when none was picked and there is no area', () => {
    render(<PurchaseSummary group={{ ...GROUP, areaName: null }} picked={null} country="NL" billing={CREDITS_PAY} credits={800} boughtTokens={500} />);
    expect(screen.getByText(t.search.anyNumberNoArea)).toBeInTheDocument();
  });

  it('leaves the balance row out while the balance is unknown', () => {
    render(<PurchaseSummary group={GROUP} picked={PICKED} country="NL" billing={CREDITS_PAY} credits={800} boughtTokens={null} />);
    expect(screen.queryByText(t.confirm.balanceRow)).not.toBeInTheDocument();
  });

  it('prices a number on the plan’s bill in euros and shows the credits as what pays for calls', () => {
    render(
      <PurchaseSummary group={GROUP} picked={PICKED} country="NL" billing={PLAN} credits={800} boughtTokens={20} />,
    );
    expect(screen.getByText('€2.50')).toBeInTheDocument();
    expect(screen.getByText(t.confirm.callCreditsRow)).toBeInTheDocument();
    expect(screen.getByText('800 credits (€8.00)')).toBeInTheDocument();
    expect(screen.queryByText(t.confirm.balanceRow)).not.toBeInTheDocument();
  });
});

describe('ChargedNow', () => {
  it('says what is charged when paying, and that it is the rest of this month', () => {
    render(<ChargedNow group={GROUP} billing={CREDITS_PAY} />);
    expect(screen.getByText(t.confirm.chargeRow)).toBeInTheDocument();
    expect(screen.getByText('120 credits (€1.20)')).toBeInTheDocument();
    expect(screen.getByText(t.search.firstChargeHint)).toBeInTheDocument();
  });

  it('says it is the rest of the plan’s month on the plan’s bill, and a whole month without a plan', () => {
    const { rerender } = render(<ChargedNow group={GROUP} billing={PLAN} />);
    expect(screen.getByText('€1.20')).toBeInTheDocument();
    expect(screen.getByText(t.search.firstChargeHintPlan)).toBeInTheDocument();
    rerender(<ChargedNow group={GROUP} billing={PLAN_REQUIRED} />);
    expect(screen.getByText(t.search.firstChargeHintFirstMonth)).toBeInTheDocument();
  });
});

describe('ConfirmStep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says what the carrier still asks and the terms, without a summary of its own', () => {
    render(<ConfirmStep {...props()} />);
    expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    expect(screen.getByLabelText(t.confirm.displayNameLabel)).toBeInTheDocument();
    expect(screen.getByText(/then 250 credits \(€2\.50\) a month on the 1st/)).toBeInTheDocument();
    expect(screen.queryByText(t.confirm.numberRow)).not.toBeInTheDocument();
  });

  it('does not warn while the balance is unknown', () => {
    render(<ConfirmStep {...props({ boughtTokens: null })} />);
    expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
  });

  it('warns how many credits are missing and offers a top-up', async () => {
    const p = props({ boughtTokens: 20 });
    render(<ConfirmStep {...p} />);
    expect(screen.getByText(t.confirm.insufficientTitle)).toBeInTheDocument();
    expect(screen.getByText(t.confirm.insufficient, { exact: false })).toBeInTheDocument();
    expect(screen.getByText('You need 100 more credits.', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(t.confirm.topUpDenied, { exact: false })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: t.confirm.topUp }));
    expect(p.onTopUp).toHaveBeenCalledTimes(1);
  });

  it('shows the same shortfall for a person who may not top up, without the button', () => {
    render(<ConfirmStep {...props({ boughtTokens: 20, canTopUp: false })} />);
    expect(screen.queryByRole('button', { name: t.confirm.topUp })).not.toBeInTheDocument();
    expect(screen.getByText(t.confirm.topUpDenied, { exact: false })).toBeInTheDocument();
  });

  it("uses the server's figures when the purchase was refused for lack of credits", () => {
    render(
      <ConfirmStep
        {...props({ insufficient: { required: 1200, currentBalance: 300 }, boughtTokens: 1500 })}
      />,
    );
    expect(screen.getByText('You need 1,200 credits (€12.00) and have 300 credits (€3.00).', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/more credits/)).not.toBeInTheDocument();
  });

  it('falls back to the plain notice when the server sent no figures', () => {
    render(<ConfirmStep {...props({ insufficient: {}, boughtTokens: null })} />);
    expect(screen.getByText(t.confirm.insufficient, { exact: false })).toBeInTheDocument();
  });

  it('falls back to the plain notice when the server sent only half the figures', () => {
    render(<ConfirmStep {...props({ insufficient: { required: 500 }, boughtTokens: null })} />);
    expect(screen.getByText(t.confirm.insufficient, { exact: false })).toBeInTheDocument();
  });

  it('pays with the entered name and sends the form values', async () => {
    const p = props();
    renderWithPay(p);
    await userEvent.type(screen.getByLabelText(t.confirm.displayNameLabel), 'Support');
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 credits (€1.20) and order' }));
    await waitFor(() => expect(p.onPay).toHaveBeenCalledWith({ serviceDescription: '', displayName: 'Support', autoTopUp: false }));
    expect(p.onValuesChange).toHaveBeenLastCalledWith({ serviceDescription: '', displayName: 'Support', autoTopUp: false });
  });

  it('does not ask for a service description unless the carrier requires one', () => {
    render(<ConfirmStep {...props()} />);
    expect(screen.queryByLabelText(t.confirm.serviceDescriptionLabel)).not.toBeInTheDocument();
  });

  it('requires the service description when the carrier asks for it', async () => {
    const p = props({ serviceDescriptionRequired: true });
    renderWithPay(p);
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 credits (€1.20) and order' }));
    expect(await screen.findByText(t.identity.errors.required)).toBeInTheDocument();
    expect(p.onPay).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(t.confirm.serviceDescriptionLabel), '  Customer line ');
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 credits (€1.20) and order' }));
    await waitFor(() => expect(p.onPay).toHaveBeenCalledTimes(1));
    expect(p.onPay).toHaveBeenCalledWith({ serviceDescription: 'Customer line', displayName: '', autoTopUp: false });
  });

  it('shows the ordering state and blocks the form while paying', () => {
    renderWithPay(props({ isPaying: true, serviceDescriptionRequired: true }));
    expect(screen.getByRole('button', { name: t.confirm.paying })).toBeDisabled();
    expect(screen.getByLabelText(t.confirm.displayNameLabel)).toBeDisabled();
    expect(screen.getByLabelText(t.confirm.serviceDescriptionLabel)).toBeDisabled();
  });

  it('disables paying for a person who may not buy numbers', () => {
    renderWithPay(props(), false);
    expect(screen.getByRole('button', { name: 'Pay 120 credits (€1.20) and order' })).toBeDisabled();
  });

  describe('on the plan’s bill', () => {
    const TOP_UP: AutoTopUpSettings = {
      available: true,
      paymentMethod: true,
      enabled: false,
      threshold: 200,
      amount: 1000,
      lastTopUpAt: null,
      failedAt: null,
    };

    it('charges euros before VAT, whatever the credit balance is', () => {
      renderWithPay(props({ billing: PLAN, boughtTokens: 20 }));
      expect(screen.getByRole('button', { name: 'Pay €1.20 excl. VAT and order' })).toBeEnabled();
      expect(screen.getByText(/then €2\.50 a month with your plan, from January 14, 2027\./)).toBeInTheDocument();
      // Credits don't pay for this number, so too few of them are no obstacle.
      expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
    });

    it('says a paid plan is needed, with the billing page in a new tab', () => {
      render(<ConfirmStep {...props({ billing: PLAN_REQUIRED })} />);
      expect(screen.getByText(t.billing.planRequiredTitle)).toBeInTheDocument();
      const link = screen.getByRole('link', { name: 'Open billing (opens in a new tab)' });
      expect(link).toHaveAttribute('href', '/settings/billing');
      expect(link).toHaveAttribute('target', '_blank');
      expect(screen.getByText(/The first month is charged when you order/)).toBeInTheDocument();
    });

    it('shows what the purchase was refused for', () => {
      render(<ConfirmStep {...props({ billing: PLAN, refusal: 'paymentFailed', canTopUp: false })} />);
      expect(screen.getByText(t.billing.paymentFailedTitle)).toBeInTheDocument();
      expect(screen.getByText(t.billing.askAdmin, { exact: false })).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('offers auto top-up unticked, says what it buys, and sends the choice along', async () => {
      const p = props({ billing: PLAN, autoTopUp: TOP_UP });
      renderWithPay(p);
      const offer = screen.getByRole('checkbox', { name: t.confirm.autoTopUpLabel });
      expect(offer).not.toBeChecked();
      expect(offer).toHaveAccessibleDescription(/below 200 credits, 1,000 credits are bought for €10\.00/);
      await userEvent.click(offer);
      await userEvent.click(screen.getByRole('button', { name: 'Pay €1.20 excl. VAT and order' }));
      await waitFor(() =>
        expect(p.onPay).toHaveBeenCalledWith({ serviceDescription: '', displayName: '', autoTopUp: true }),
      );
    });

    it('offers no auto top-up when there is none to offer', () => {
      render(<ConfirmStep {...props({ billing: PLAN })} />);
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });
  });
});
