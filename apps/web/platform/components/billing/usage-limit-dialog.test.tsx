import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultStore } from 'jotai';

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  features: new Set<string>(),
  push: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/edition', () => ({
  isFeatureAvailable: (feature: string) => !mocks.features.has(feature),
  billingProvider: () => 'mollie',
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useCreditsBalance: () => ({ data: { data: { currentBalance: 40 } } }),
  useBuyCredits: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/components/pricing-dialog', () => ({ PricingDialog: () => <p>pricing dialog</p> }));
vi.mock('@/app/settings/billing/buy-credits-dialog', () => ({ BuyCreditsDialog: () => <p>buy credits dialog</p> }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { dismissUsageLimit, reportUsageLimit, usageLimitAtom } from '@/lib/api/usage-limit';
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

describe('UsageLimitDialogHost', () => {
  beforeEach(() => {
    dismissUsageLimit();
    mocks.can.mockReset();
    mocks.can.mockReturnValue(true);
    mocks.features.clear();
  });

  it('renders nothing until a metered action is refused', () => {
    render(<UsageLimitDialogHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says which meter is full, how much is used and when it starts again', async () => {
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    expect(await screen.findByText(ts.title)).toBeTruthy();
    expect(screen.getByText('Emails sent: 3,000 of 3,000 used this month.')).toBeTruthy();
    expect(screen.getByText('The allowance starts again on January 1, 2027.')).toBeTruthy();
  });

  it('offers both actions when both would help', async () => {
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    expect(await screen.findByRole('button', { name: ts.upgrade })).toBeTruthy();
    expect(screen.getByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.getByRole('button', { name: ts.close })).toBeTruthy();
  });

  it('offers only what the refusal says would help', async () => {
    render(<UsageLimitDialogHost />);
    reportUsageLimit({ ...refusal, upgrade: false });
    expect(await screen.findByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
  });

  it('offers no plan on an install without plans', async () => {
    mocks.features.add('billing');
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    expect(await screen.findByRole('button', { name: ts.topUp })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
  });

  it('asks someone who cannot manage billing to ask a workspace owner', async () => {
    mocks.can.mockReturnValue(false);
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    expect(await screen.findByText(ts.askOwner)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.upgrade })).toBeNull();
    expect(screen.queryByRole('button', { name: ts.topUp })).toBeNull();
    expect(screen.getByRole('button', { name: ts.close })).toBeTruthy();
  });

  it('says the wallet is empty when that is the reason', async () => {
    render(<UsageLimitDialogHost />);
    reportUsageLimit({ ...refusal, reason: 'wallet_empty' });
    expect(await screen.findByText(ts.walletEmpty)).toBeTruthy();
  });

  it('opens the pricing dialog from Upgrade plan', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.upgrade }));
    expect(await screen.findByText('pricing dialog')).toBeTruthy();
  });

  it('opens the credit purchase from Top up credits', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.topUp }));
    expect(await screen.findByText('buy credits dialog')).toBeTruthy();
  });

  it('closes and clears the refusal', async () => {
    const user = userEvent.setup();
    render(<UsageLimitDialogHost />);
    reportUsageLimit(refusal);
    await user.click(await screen.findByRole('button', { name: ts.close }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });
});
