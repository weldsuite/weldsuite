import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BillingExtraItem, BillingExtras } from '@/lib/api/domains/billing';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  intercept: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError, info: vi.fn() } }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useUpdateExtras: () => ({ mutateAsync: mocks.update, isPending: false }),
}));
vi.mock('@/hooks/use-billing-details-gate', () => ({
  useBillingDetailsGate: () => ({ intercept: mocks.intercept, dialogProps: { open: false, onOpenChange: vi.fn() } }),
}));
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({ BillingDetailsDialog: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { EMPTY_BILLING_DETAILS } from '@/app/settings/billing/billing-details';
import { PlanExtras } from './plan-extras';

const te = en.settings.billing.extras;
const tc = en.settings.billing.consumer;

const member: BillingExtraItem = {
  kind: 'member',
  price: 200,
  max: 4,
  quantity: 0,
  scheduledQuantity: null,
  chargeNow: 135,
  lower: [],
};
const storage: BillingExtraItem = {
  ...member,
  kind: 'storage100',
  quantity: 2,
  lower: [
    { quantity: 0, left: 1, refund: 135 },
    { quantity: 1, left: 1, refund: 135 },
  ],
};

function show(items: BillingExtraItem[], more: Partial<BillingExtras> = {}, canManage = true) {
  render(
    <PlanExtras
      extras={{ currency: 'EUR', includesVat: true, nextChargeAt: '2027-04-01T09:00:00Z', unavailable: null, items, ...more }}
      withdrawUntil="2027-03-25T09:00:00Z"
      canManage={canManage}
      billingDetails={EMPTY_BILLING_DETAILS}
    />,
  );
  return userEvent.setup();
}

const answer = { quantity: 1, scheduledQuantity: null, effectiveAt: null, charged: 0, refund: 0 };

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.intercept.mockReturnValue(false);
  mocks.update.mockResolvedValue(answer);
});

describe('PlanExtras', () => {
  it('says that VAT comes on top of a business plan, and only there', async () => {
    const user = show([{ ...storage, price: 500, quantity: 0, lower: [] }], { includesVat: false });
    expect(screen.getByText('€5 a month each, excl. VAT')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Add/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(te.vatAdded)).toBeInTheDocument();
    expect(dialog.queryByText(/incl\. VAT/)).toBeNull();
  });

  it('orders with what is paid now and every month on the button', async () => {
    const user = show([member]);
    expect(screen.getByText(/incl\. VAT/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${te.add}: ${te.member}` }));
    const dialog = await screen.findByRole('dialog', { name: te.member });
    await user.click(within(dialog).getByRole('button', { name: te.more }));

    expect(within(dialog).getByText(/You pay €2.70 now .* From Apr 1, 2027 it costs €4 a month/)).toBeInTheDocument();
    expect(within(dialog).getByText(/without giving a reason until the end of Mar 25, 2027/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Order and pay €2.70 now, then €4 a month' }));
    expect(mocks.update).toHaveBeenCalledWith({ kind: 'member', quantity: 2 });
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(te.ordered));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stops at the maximum of the plan', async () => {
    const user = show([{ ...member, max: 1 }]);
    await user.click(screen.getByRole('button', { name: `${te.add}: ${te.member}` }));
    expect(await screen.findByRole('button', { name: te.more })).toBeDisabled();
    expect(screen.getByText('Your plan allows at most 1.')).toBeInTheDocument();
  });

  it('says what ends now with the money back, and what ends later', async () => {
    mocks.update.mockResolvedValue({ ...answer, refund: 135 });
    const user = show([storage]);
    await user.click(screen.getByRole('button', { name: `${te.change}: ${te.storage100}` }));
    const dialog = await screen.findByRole('dialog', { name: te.storage100 });
    expect(within(dialog).getByRole('button', { name: te.change })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: te.fewer }));
    expect(within(dialog).getByText(/withdraw from 1 × 100 GB extra storage.*€1.35 back/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/From Apr 1, 2027 you have/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: te.fewer }));
    expect(within(dialog).getByText('From Apr 1, 2027 you have 0.')).toBeInTheDocument();
    expect(within(dialog).getByText(te.storageNote)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: tc.withdrawConfirm }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('€1.35')));
  });

  it('takes a planned reduction back', async () => {
    const user = show([{ ...storage, scheduledQuantity: 0 }]);
    expect(screen.getByText('You have 2 until Apr 1, 2027, then 0')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${te.change}: ${te.storage100}` }));
    await user.click(await screen.findByRole('button', { name: te.more }));
    await user.click(screen.getByRole('button', { name: te.more }));
    await user.click(screen.getByRole('button', { name: te.keep }));
    expect(mocks.update).toHaveBeenCalledWith({ kind: 'storage100', quantity: 2 });
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(te.kept));
  });

  it('keeps the dialog open with the reason when the server refuses', async () => {
    mocks.update.mockRejectedValue(new Error('Remove members first.'));
    const user = show([member]);
    await user.click(screen.getByRole('button', { name: `${te.add}: ${te.member}` }));
    await user.click(await screen.findByRole('button', { name: /Order and pay/ }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Remove members first.'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('sells nothing during the trial, and what is there can still end when the plan does', async () => {
    const user = show([member, storage], { unavailable: 'ending' });
    expect(screen.getByText(te.planEnding)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${te.add}: ${te.member}` })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${te.change}: ${te.storage100}` }));
    expect(await screen.findByRole('button', { name: te.more })).toBeDisabled();
    expect(screen.getByRole('button', { name: te.fewer })).toBeEnabled();
  });

  it('offers no change while a payment is open, or without the permission', () => {
    show([storage], { unavailable: 'past_due' });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('leaves out what is no longer sold', () => {
    show([{ ...member, max: 0 }, storage], {}, false);
    expect(screen.queryByText(te.member)).not.toBeInTheDocument();
    expect(screen.getByText('You have 2')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
