import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AutoTopUpSettings as Settings } from '@weldsuite/app-api-client/schemas/credits';

const mocks = vi.hoisted(() => ({
  settings: undefined as Settings | undefined,
  mutateAsync: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useAutoTopUp: (enabled: boolean) => ({ data: enabled ? mocks.settings : undefined }),
  useUpdateAutoTopUp: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { en } from '@weldsuite/i18n/locales/en';
import { AutoTopUpSettings } from './auto-top-up-settings';

const ta = en.settings.billing.creditsWallet.autoTopUp;

function settings(overrides: Partial<Settings> = {}): Settings {
  return {
    available: true,
    paymentMethod: true,
    enabled: false,
    threshold: 1_000,
    amount: 5_000,
    lastTopUpAt: null,
    failedAt: null,
    ...overrides,
  };
}

const toggle = () => screen.getByRole('switch', { name: ta.enable });
const thresholdField = () => screen.getByRole('spinbutton', { name: ta.thresholdLabel });
const amountField = () => screen.getByRole('spinbutton', { name: ta.amountLabel });
const saveButton = () => screen.getByRole('button', { name: en.common.actions.save });
const errorShown = () => screen.queryByText(/Enter a whole number of credits/);

describe('AutoTopUpSettings', () => {
  beforeEach(() => {
    mocks.settings = settings();
    mocks.mutateAsync.mockReset().mockImplementation(async (body: Partial<Settings>) => settings(body));
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
  });

  it('is not offered where the install cannot run it, or to who cannot manage billing', () => {
    mocks.settings = settings({ available: false });
    const { container, rerender } = render(<AutoTopUpSettings canManage />);
    expect(container).toBeEmptyDOMElement();

    mocks.settings = settings();
    rerender(<AutoTopUpSettings canManage={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<AutoTopUpSettings canManage />);
    expect(screen.getByRole('region', { name: ta.title })).toBeInTheDocument();
  });

  it('saves the switch, the threshold and the amount, and says what it will buy', async () => {
    const user = userEvent.setup();
    render(<AutoTopUpSettings canManage priceNote="Prices exclude VAT." />);

    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle());
    await user.clear(thresholdField());
    await user.type(thresholdField(), '500');
    await user.clear(amountField());
    await user.type(amountField(), '2000');

    expect(
      screen.getByText('When the balance drops below 500 credits, 2,000 credits are bought for €20.00.'),
    ).toBeInTheDocument();
    expect(screen.getByText(`${ta.onceADay} Prices exclude VAT.`)).toBeInTheDocument();

    await user.click(saveButton());

    expect(mocks.mutateAsync).toHaveBeenCalledWith({ enabled: true, threshold: 500, amount: 2000 });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(ta.saved);
  });

  it('cannot be turned on without a payment method, and says where to add one', () => {
    mocks.settings = settings({ paymentMethod: false });
    render(<AutoTopUpSettings canManage />);

    expect(toggle()).toBeDisabled();
    expect(toggle()).toHaveAccessibleDescription(ta.noPaymentMethod);
  });

  it('can still be turned off when the payment method is gone', () => {
    mocks.settings = settings({ paymentMethod: false, enabled: true });
    render(<AutoTopUpSettings canManage />);

    expect(toggle()).toBeEnabled();
    expect(toggle()).toHaveAttribute('aria-checked', 'true');
  });

  it('says a failed charge turned it off, and when the last one ran', () => {
    mocks.settings = settings({
      failedAt: '2026-12-05T10:00:00.000Z',
      lastTopUpAt: '2026-12-04T09:30:00.000Z',
    });
    render(<AutoTopUpSettings canManage />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Auto top-up was turned off on Dec 5, 2026 because the charge failed.',
    );
    expect(screen.getByText(/^Last auto top-up: Dec 4, 2026/)).toBeInTheDocument();
  });

  it('says what is wrong once a field is left, and refuses to save until it is fixed', async () => {
    const user = userEvent.setup();
    render(<AutoTopUpSettings canManage />);

    await user.clear(amountField());
    await user.type(amountField(), '999');
    expect(errorShown()).not.toBeInTheDocument();
    await user.tab();
    expect(errorShown()).toHaveTextContent('Enter a whole number of credits from 1,000 to 1,000,000.');
    expect(amountField()).toHaveAttribute('aria-invalid', 'true');
    expect(amountField()).toHaveAccessibleDescription(/from 1,000 to 1,000,000/);

    await user.clear(thresholdField());
    await user.click(saveButton());

    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    // The first wrong field takes focus, with its error.
    expect(thresholdField()).toHaveFocus();
    expect(thresholdField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a whole number of credits from 1 to 1,000,000.')).toBeInTheDocument();

    await user.type(thresholdField(), '200');
    await user.clear(amountField());
    await user.type(amountField(), '1000');
    expect(errorShown()).not.toBeInTheDocument();
    await user.click(saveButton());
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ enabled: false, threshold: 200, amount: 1000 });
  });

  it('asks for a payment method when the server refuses for want of one', async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockRejectedValue({
      isApiError: true,
      status: 400,
      body: { error: { code: 'PAYMENT_METHOD_REQUIRED', message: 'Add a payment method' } },
    });
    render(<AutoTopUpSettings canManage />);

    await user.click(toggle());
    await user.click(saveButton());

    expect(mocks.toastError).toHaveBeenCalledWith(ta.paymentMethodRequired);
  });

  it('reports any other failure to save', async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockRejectedValue(new Error('offline'));
    render(<AutoTopUpSettings canManage />);

    await user.click(saveButton());

    expect(mocks.toastError).toHaveBeenCalledWith(ta.saveFailed);
  });
});
