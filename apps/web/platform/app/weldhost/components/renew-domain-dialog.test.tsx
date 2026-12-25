import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import { toast } from 'sonner';

const env = vi.hoisted(() => ({
  renew: vi.fn(),
  redirect: vi.fn(),
  price: { data: undefined as unknown, isLoading: false },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-host-queries', () => ({
  useRenewDomain: () => ({ mutateAsync: env.renew, isPending: false }),
  useDomainRenewalPrice: () => env.price,
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceSettings: () => ({ data: undefined }) }));
vi.mock('@/lib/host/domain-purchase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/host/domain-purchase-client')>()),
  redirectToCheckout: env.redirect,
}));
// The real dialog saves through the settings API; here it only says it saved.
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({
  BillingDetailsDialog: ({ open, onSaved }: { open: boolean; onSaved: () => void }) =>
    open ? (
      <button type="button" onClick={onSaved}>
        Save billing details
      </button>
    ) : null,
}));

import { RenewDomainDialog } from './renew-domain-dialog';

const td = en.host.domainDetail;
const domain = { id: 'dom_1', fullDomain: 'getacme.com' };

function apiError(status: number, code: string, message = code) {
  return new ApiError(message, status, { error: { code, message } });
}

/** Holds the dialog's domain the way the pages do: closing clears it. */
function Harness({ onOpenChange }: Readonly<{ onOpenChange: (open: boolean) => void }>) {
  const [current, setCurrent] = useState<typeof domain | null>(domain);
  return (
    <RenewDomainDialog
      domain={current}
      onOpenChange={(open) => {
        onOpenChange(open);
        if (!open) setCurrent(null);
      }}
    />
  );
}

function renderDialog(onOpenChange = vi.fn()) {
  render(<Harness onOpenChange={onOpenChange} />);
  return onOpenChange;
}

async function confirm() {
  await userEvent.click(screen.getByRole('button', { name: td.renewConfirm }));
}

describe('RenewDomainDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps queued once-answers; a test that stops early must not leave one behind.
    env.renew.mockReset();
    env.price = { data: undefined, isLoading: false };
  });

  it('asks before renewing, naming the domain', () => {
    renderDialog();
    expect(screen.getByText(td.renewTitle.replace('{domain}', 'getacme.com'))).toBeInTheDocument();
    expect(env.renew).not.toHaveBeenCalled();
  });

  it('tells private people what they will pay, VAT included', () => {
    env.price.data = { price: 1815, currency: 'EUR', priceIncludesVat: true };
    renderDialog();
    expect(
      screen.getByText(
        td.renewDescriptionInclVat.replace('{domain}', 'getacme.com').replace('{price}', '€18.15'),
      ),
    ).toBeInTheDocument();
  });

  it('keeps the words of a workspace for work, which pays VAT on top', () => {
    env.price.data = { price: 1500, currency: 'EUR', priceIncludesVat: false };
    renderDialog();
    expect(
      screen.getByText(td.renewDescription.replace('{domain}', 'getacme.com')),
    ).toBeInTheDocument();
  });

  it('waits for the price before it can be confirmed', () => {
    env.price.isLoading = true;
    renderDialog();
    expect(screen.getByRole('button', { name: td.renewConfirm })).toBeDisabled();
  });

  it('is closed while no domain is set', () => {
    render(<RenewDomainDialog domain={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: td.renewConfirm })).not.toBeInTheDocument();
  });

  it('says the domain is renewed and closes when the mandate paid at once', async () => {
    env.renew.mockResolvedValue({ renewal: 'renewed' });
    const onOpenChange = renderDialog();
    await confirm();
    expect(env.renew).toHaveBeenCalledWith('dom_1');
    expect(toast.success).toHaveBeenCalledWith(td.renewDone.replace('{domain}', 'getacme.com'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says the renewal follows the payment when the charge is still clearing', async () => {
    env.renew.mockResolvedValue({ renewal: 'pending' });
    const onOpenChange = renderDialog();
    await confirm();
    expect(toast.success).toHaveBeenCalledWith(td.renewPending);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends the person to Mollie's checkout when there is no mandate", async () => {
    env.renew.mockResolvedValue({ renewal: 'checkout', checkoutUrl: 'https://mollie.test/pay/1' });
    const onOpenChange = renderDialog();
    await confirm();
    expect(toast.success).toHaveBeenCalledWith(td.renewRedirecting);
    expect(env.redirect).toHaveBeenCalledWith('https://mollie.test/pay/1');
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('asks for the billing details first, then renews once they are saved', async () => {
    env.renew
      .mockRejectedValueOnce(apiError(400, 'BILLING_DETAILS_REQUIRED'))
      .mockResolvedValueOnce({ renewal: 'renewed' });
    const onOpenChange = renderDialog();
    await confirm();
    expect(toast.error).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await userEvent.click(await screen.findByRole('button', { name: 'Save billing details' }));
    await waitFor(() => expect(env.renew).toHaveBeenCalledTimes(2));
    expect(toast.success).toHaveBeenCalledWith(td.renewDone.replace('{domain}', 'getacme.com'));
  });

  it('explains a refused payment', async () => {
    env.renew.mockRejectedValue(apiError(402, 'PAYMENT_REQUIRED'));
    const onOpenChange = renderDialog();
    await confirm();
    expect(toast.error).toHaveBeenCalledWith(td.renewPaymentRequired);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('says renewing is not available on an install that does not sell domains', async () => {
    env.renew.mockRejectedValue(apiError(503, 'DOMAIN_PURCHASE_UNAVAILABLE'));
    renderDialog();
    await confirm();
    expect(toast.error).toHaveBeenCalledWith(td.renewUnavailable);
  });
});
