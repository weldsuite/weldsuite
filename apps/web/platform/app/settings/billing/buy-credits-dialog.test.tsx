import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { BuyCreditsDialog } from './buy-credits-dialog';

const ts = en.settings.billing.creditsWallet;

function renderDialog(props: Partial<Parameters<typeof BuyCreditsDialog>[0]> = {}) {
  const onBuy = vi.fn();
  render(<BuyCreditsDialog open onOpenChange={vi.fn()} balance={40} pending={false} onBuy={onBuy} {...props} />);
  return { onBuy };
}

const amountField = () => screen.getByRole('spinbutton', { name: ts.amountLabel });
/** The submit button: the presets are radios, so only it is a button that names a price. */
const buyButton = (price: RegExp) => screen.getByRole('button', { name: price });
const errorShown = () => screen.queryByText(/Enter a whole number of credits/);

describe('BuyCreditsDialog', () => {
  it('buys a preset, a thousand credits to start with', async () => {
    const user = userEvent.setup();
    const { onBuy } = renderDialog();

    expect(screen.getByRole('dialog', { name: ts.buyCredits })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /€10\.00/ })).toHaveAttribute('aria-checked', 'true');
    expect(amountField()).toHaveValue(1000);

    await user.click(screen.getByRole('radio', { name: /€50\.00/ }));
    expect(amountField()).toHaveValue(5000);
    await user.click(buyButton(/for €50\.00$/));

    expect(onBuy).toHaveBeenCalledWith(5000);
  });

  it('buys any amount typed in, a cent a credit', async () => {
    const user = userEvent.setup();
    const { onBuy } = renderDialog();

    await user.clear(amountField());
    await user.type(amountField(), '2500');
    // Not a preset: none is selected.
    for (const preset of screen.getAllByRole('radio')) expect(preset).toHaveAttribute('aria-checked', 'false');
    await user.click(buyButton(/for €25\.00$/));

    expect(onBuy).toHaveBeenCalledWith(2500);
  });

  it('says what is wrong once the field is left, not while typing, and clears it once fixed', async () => {
    const user = userEvent.setup();
    renderDialog();
    const field = amountField();

    await user.clear(field);
    await user.type(field, '500');
    expect(field).toHaveAttribute('aria-invalid', 'false');
    expect(errorShown()).not.toBeInTheDocument();

    await user.tab();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    const error = errorShown();
    expect(error).toBeInTheDocument();
    const errorId = error?.closest('p')?.id;
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(errorId);
    // The icon says it is an error, in words.
    expect(screen.getByRole('img', { name: en.common.labels.error })).toBeInTheDocument();

    await user.type(field, '0');
    expect(field).toHaveValue(5000);
    expect(field).toHaveAttribute('aria-invalid', 'false');
    expect(errorShown()).not.toBeInTheDocument();
    expect(field.getAttribute('aria-describedby')).not.toContain(errorId);
  });

  it('refuses an amount it cannot sell and moves focus to the field', async () => {
    const user = userEvent.setup();
    const { onBuy } = renderDialog();

    await user.clear(amountField());
    await user.type(amountField(), '2000000');
    await user.click(screen.getByRole('button', { name: ts.buyCredits }));

    expect(onBuy).not.toHaveBeenCalled();
    expect(errorShown()).toBeInTheDocument();
    expect(amountField()).toHaveFocus();
    expect(amountField()).toHaveAttribute('aria-invalid', 'true');
  });

  it('says the prices exclude VAT when plans are billed through Mollie', () => {
    renderDialog({ priceNote: en.settings.billing.mollie.excludingVat });
    expect(screen.getByText(en.settings.billing.mollie.excludingVat)).toBeInTheDocument();
  });

  it('has no note without one', () => {
    renderDialog();
    expect(screen.queryByText(en.settings.billing.mollie.excludingVat)).not.toBeInTheDocument();
  });

  it("can't be sent twice while the checkout starts", async () => {
    const user = userEvent.setup();
    const { onBuy } = renderDialog({ pending: true });

    expect(buyButton(/for €10\.00$/)).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(ts.redirecting);
    await user.click(buyButton(/for €10\.00$/));
    expect(onBuy).not.toHaveBeenCalled();
  });
});
