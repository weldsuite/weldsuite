import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NumberGroup } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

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

function props(overrides: Partial<ConfirmStepProps> = {}): ConfirmStepProps {
  return {
    group: GROUP,
    formId: 'confirm-form',
    serviceDescriptionRequired: false,
    values: { serviceDescription: '', displayName: '' },
    onValuesChange: vi.fn(),
    boughtTokens: 500,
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
      <PayButton formId={p.formId} isPaying={p.isPaying} canPay={canPay} firstChargeTokens={p.group.firstChargeTokens} />
    </>,
  );
}

describe('PurchaseSummary', () => {
  it('lists what is bought, what it costs each month and the balance', () => {
    render(<PurchaseSummary group={GROUP} picked={PICKED} country="NL" boughtTokens={500} />);
    expect(screen.getByText('+31201234567')).toBeInTheDocument();
    expect(screen.getByText('Netherlands')).toBeInTheDocument();
    expect(screen.getByText('Local')).toBeInTheDocument();
    expect(screen.getByText('250 tokens')).toBeInTheDocument();
    expect(screen.getByText(t.confirm.balanceRow)).toBeInTheDocument();
    expect(screen.getByText('500 tokens')).toBeInTheDocument();
  });

  it('describes any number of the area when none was picked', () => {
    render(<PurchaseSummary group={GROUP} picked={null} country="NL" boughtTokens={500} />);
    expect(screen.getByText('You get a number in Amsterdam.')).toBeInTheDocument();
  });

  it('describes any number of the group when none was picked and there is no area', () => {
    render(<PurchaseSummary group={{ ...GROUP, areaName: null }} picked={null} country="NL" boughtTokens={500} />);
    expect(screen.getByText(t.search.anyNumberNoArea)).toBeInTheDocument();
  });

  it('leaves the balance row out while the balance is unknown', () => {
    render(<PurchaseSummary group={GROUP} picked={PICKED} country="NL" boughtTokens={null} />);
    expect(screen.queryByText(t.confirm.balanceRow)).not.toBeInTheDocument();
  });
});

describe('ChargedNow', () => {
  it('says what is charged when paying, and that it is the rest of this month', () => {
    render(<ChargedNow group={GROUP} />);
    expect(screen.getByText(t.confirm.chargeRow)).toBeInTheDocument();
    expect(screen.getByText('120 tokens')).toBeInTheDocument();
    expect(screen.getByText(t.search.firstChargeHint)).toBeInTheDocument();
  });
});

describe('ConfirmStep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says what the carrier still asks and the terms, without a summary of its own', () => {
    render(<ConfirmStep {...props()} />);
    expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    expect(screen.getByLabelText(t.confirm.displayNameLabel)).toBeInTheDocument();
    expect(screen.getByText(/then 250 tokens a month on the 1st/)).toBeInTheDocument();
    expect(screen.queryByText(t.confirm.numberRow)).not.toBeInTheDocument();
  });

  it('does not warn while the balance is unknown', () => {
    render(<ConfirmStep {...props({ boughtTokens: null })} />);
    expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
  });

  it('warns how many tokens are missing and offers a top-up', async () => {
    const p = props({ boughtTokens: 20 });
    render(<ConfirmStep {...p} />);
    expect(screen.getByText(t.confirm.insufficientTitle)).toBeInTheDocument();
    expect(screen.getByText(t.confirm.insufficient, { exact: false })).toBeInTheDocument();
    expect(screen.getByText('You need 100 more tokens.', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(t.confirm.topUpDenied, { exact: false })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: t.confirm.topUp }));
    expect(p.onTopUp).toHaveBeenCalledTimes(1);
  });

  it('shows the same shortfall for a person who may not top up, without the button', () => {
    render(<ConfirmStep {...props({ boughtTokens: 20, canTopUp: false })} />);
    expect(screen.queryByRole('button', { name: t.confirm.topUp })).not.toBeInTheDocument();
    expect(screen.getByText(t.confirm.topUpDenied, { exact: false })).toBeInTheDocument();
  });

  it("uses the server's figures when the purchase was refused for lack of tokens", () => {
    render(
      <ConfirmStep
        {...props({ insufficient: { required: 1200, currentBalance: 300 }, boughtTokens: 1500 })}
      />,
    );
    expect(screen.getByText('You need 1,200 tokens and have 300 tokens.', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/more tokens/)).not.toBeInTheDocument();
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
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 tokens and order' }));
    await waitFor(() => expect(p.onPay).toHaveBeenCalledWith({ serviceDescription: '', displayName: 'Support' }));
    expect(p.onValuesChange).toHaveBeenLastCalledWith({ serviceDescription: '', displayName: 'Support' });
  });

  it('does not ask for a service description unless the carrier requires one', () => {
    render(<ConfirmStep {...props()} />);
    expect(screen.queryByLabelText(t.confirm.serviceDescriptionLabel)).not.toBeInTheDocument();
  });

  it('requires the service description when the carrier asks for it', async () => {
    const p = props({ serviceDescriptionRequired: true });
    renderWithPay(p);
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 tokens and order' }));
    expect(await screen.findByText(t.identity.errors.required)).toBeInTheDocument();
    expect(p.onPay).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(t.confirm.serviceDescriptionLabel), '  Customer line ');
    await userEvent.click(screen.getByRole('button', { name: 'Pay 120 tokens and order' }));
    await waitFor(() => expect(p.onPay).toHaveBeenCalledTimes(1));
    expect(p.onPay).toHaveBeenCalledWith({ serviceDescription: 'Customer line', displayName: '' });
  });

  it('shows the ordering state and blocks the form while paying', () => {
    renderWithPay(props({ isPaying: true, serviceDescriptionRequired: true }));
    expect(screen.getByRole('button', { name: t.confirm.paying })).toBeDisabled();
    expect(screen.getByLabelText(t.confirm.displayNameLabel)).toBeDisabled();
    expect(screen.getByLabelText(t.confirm.serviceDescriptionLabel)).toBeDisabled();
  });

  it('disables paying for a person who may not buy numbers', () => {
    renderWithPay(props(), false);
    expect(screen.getByRole('button', { name: 'Pay 120 tokens and order' })).toBeDisabled();
  });
});
