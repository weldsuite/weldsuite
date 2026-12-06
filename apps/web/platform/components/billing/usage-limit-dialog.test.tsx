import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultStore } from 'jotai';

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  features: new Set<string>(),
  push: vi.fn(),
  buy: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: mocks.toastError, info: mocks.toastInfo } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/edition', () => ({
  isFeatureAvailable: (feature: string) => !mocks.features.has(feature),
  billingProvider: () => 'mollie',
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useCreditsBalance: () => ({ data: { data: { currentBalance: 40 } } }),
  useBuyCredits: () => ({ mutateAsync: mocks.buy, isPending: false }),
}));
vi.mock('@/hooks/use-billing-details-gate', () => ({
  isBillingDetailsRequired: (err: unknown) => err === 'billing details required',
}));
vi.mock('@/components/pricing-dialog', () => ({
  PricingDialog: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => (
    <div>
      <p>pricing dialog</p>
      <button type="button" onClick={() => onOpenChange(false)}>
        close pricing
      </button>
    </div>
  ),
}));
vi.mock('@/app/settings/billing/buy-credits-dialog', () => ({
  BuyCreditsDialog: ({
    onBuy,
    onOpenChange,
    balance,
    priceNote,
  }: {
    onBuy: (amount: number) => void;
    onOpenChange: (open: boolean) => void;
    balance: number;
    priceNote?: string;
  }) => (
    <div>
      <p>buy credits dialog</p>
      <p>balance {balance}</p>
      {priceNote ? <p>{priceNote}</p> : null}
      <button type="button" onClick={() => onBuy(50)}>
        buy 50
      </button>
      <button type="button" onClick={() => onOpenChange(false)}>
        back
      </button>
    </div>
  ),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { createClientApi } from '@weldsuite/api-client';
import { reportUsageLimit } from '@weldsuite/api-client/usage-limit';
import { dismissUsageLimit, showUsageLimit, usageLimitAtom } from '@/lib/api/usage-limit';
import { UsageLimitDialogHost } from './usage-limit-dialog';

const ts = en.settings.billing.usageLimit;

const refusal = {
  meter: 'emails',
  used: 3000,
  allowance: 3000,
  reason: 'plan_stops',
  period: '2026-12',
  resetsAt: '2027-01-01T00:00:00Z',
  topUp: true,
  upgrade: true,
};

const refused = () =>
  new Response(JSON.stringify({ error: { code: 'USAGE_LIMIT_REACHED', message: 'Monthly allowance reached', details: refusal } }), {
    status: 402,
    headers: { 'content-type': 'application/json' },
  });

describe('UsageLimitDialogHost', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    dismissUsageLimit();
    mocks.can.mockReset();
    mocks.can.mockReturnValue(true);
    mocks.features.clear();
    mocks.buy.mockReset();
    mocks.push.mockReset();
    mocks.toastError.mockReset();
    mocks.toastInfo.mockReset();
  });

  it('renders nothing until a metered action is refused', () => {
    render(<UsageLimitDialogHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens when an API client is refused, and the request still rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => refused()),
    );
    render(<UsageLimitDialogHost />);
    const api = createClientApi({ getToken: () => Promise.resolve('at-1'), baseUrl: 'https://api.example.test' });
    await expect(api.post('/sign/requests', {})).rejects.toMatchObject({ status: 402, code: 'USAGE_LIMIT_REACHED' });
    expect(await screen.findByText(ts.title)).toBeTruthy();
  });

  it('stops listening once it is gone', async () => {
    const { unmount } = render(<UsageLimitDialogHost />);
    unmount();
    await reportUsageLimit(refused());
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('says which meter is full, how much is used and when it starts again', async () => {
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    expect(await screen.findByText(ts.title)).toBeTruthy();
    expect(screen.getByText('Emails sent: 3,000 of 3,000 used this month.')).toBeTruthy();
    expect(screen.getByText('The allowance starts again on January 1, 2027.')).toBeTruthy();
  });

  it('offers both actions when both would help', async () => {
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    expect(await screen.findByRole('button', { name: ts.upgrade })).toBeTruthy();
    expect(screen.getByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.getByRole('button', { name: ts.close })).toBeTruthy();
  });

  it('offers only what the refusal says would help', async () => {
    render(<UsageLimitDialogHost />);
    showUsageLimit({ ...refusal, upgrade: false });
    expect(await screen.findByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
  });

  it('offers no plan on an install without plans', async () => {
    mocks.features.add('billing');
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    expect(await screen.findByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
  });

  it('asks someone who cannot manage billing to ask a workspace owner', async () => {
    mocks.can.mockReturnValue(false);
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    expect(await screen.findByText(ts.askOwner)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
    expect(screen.queryByRole('button', { name: ts.topUp })).toBeNull();
    expect(screen.getByRole('button', { name: ts.close })).toBeTruthy();
  });

  it('says the wallet is empty when that is the reason', async () => {
    render(<UsageLimitDialogHost />);
    showUsageLimit({ ...refusal, reason: 'wallet_empty' });
    expect(await screen.findByText(ts.walletEmpty)).toBeTruthy();
  });

  it('opens the pricing dialog from Upgrade plan', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.upgrade }));
    expect(await screen.findByText('pricing dialog')).toBeTruthy();
  });

  it('opens the credit purchase from Top up credits', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.topUp }));
    expect(await screen.findByText('buy credits dialog')).toBeTruthy();
  });

  it('goes back to the limit when the pricing dialog closes', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.upgrade }));
    await user.click(await screen.findByRole('button', { name: 'close pricing' }));
    expect(await screen.findByText(ts.title)).toBeTruthy();
    expect(screen.queryByText('pricing dialog')).toBeNull();
  });

  it('shows the balance and the VAT note, and goes back to the limit from the top-up', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.topUp }));
    expect(await screen.findByText('balance 40')).toBeTruthy();
    expect(screen.getByText(en.settings.billing.mollie.excludingVat)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'back' }));
    expect(await screen.findByText(ts.title)).toBeTruthy();
  });

  it('sends the person to the checkout a top-up returns', async () => {
    const user = userEvent.setup();
    const location = globalThis.location;
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: '' } });
    try {
      mocks.buy.mockResolvedValue({ url: 'https://pay.example.test/checkout' });
      render(<UsageLimitDialogHost />);
      showUsageLimit(refusal);
      await user.click(await screen.findByRole('button', { name: ts.topUp }));
      await user.click(await screen.findByRole('button', { name: 'buy 50' }));
      expect(mocks.buy).toHaveBeenCalledWith(50);
      await vi.waitFor(() => expect(globalThis.location.href).toBe('https://pay.example.test/checkout'));
    } finally {
      Object.defineProperty(globalThis, 'location', { configurable: true, value: location });
    }
  });

  it('says the purchase failed when no checkout comes back, or the purchase fails', async () => {
    const user = userEvent.setup();
    const failed = en.settings.billing.creditsWallet.purchaseFailed;
    mocks.buy.mockResolvedValueOnce({ url: null }).mockRejectedValueOnce(new Error('nope'));
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.topUp }));
    await user.click(await screen.findByRole('button', { name: 'buy 50' }));
    await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(failed));
    await user.click(screen.getByRole('button', { name: 'buy 50' }));
    await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2));
  });

  it('sends the person to the billing page when their billing details are missing', async () => {
    const user = userEvent.setup();
    mocks.buy.mockRejectedValue('billing details required');
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.topUp }));
    await user.click(await screen.findByRole('button', { name: 'buy 50' }));
    await vi.waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/billing'));
    expect(mocks.toastInfo).toHaveBeenCalledWith(en.settings.billing.mollie.billingDetailsRequired);
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await screen.findByText(ts.title);
    await user.keyboard('{Escape}');
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('closes and clears the refusal', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    showUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.close }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });
});
