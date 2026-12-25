import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import { toast } from 'sonner';

const env = vi.hoisted(() => {
  const domains = { search: vi.fn(), check: vi.fn(), checkout: vi.fn() };
  // One object for every render, as the real hook gives.
  return { domains, api: { domains }, redirect: vi.fn() };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => env.api }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceSettings: () => ({ data: undefined }) }));
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({ BillingDetailsDialog: () => null }));
vi.mock('@/lib/host/domain-purchase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/host/domain-purchase-client')>()),
  redirectToCheckout: env.redirect,
}));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { DomainRegistrationClient } from './domain-registration-client';

const tr = en.host.registration;

function result(price: number, extra: Record<string, unknown> = {}) {
  return {
    domain_name: 'getacme.com',
    domain: 'getacme.com',
    suffix: 'com',
    status: 1,
    premium: false,
    available: true,
    currency: 'EUR',
    price,
    ...extra,
  };
}

const privateRow = (price: number) => result(price, { renewalPrice: 1815, priceIncludesVat: true });

/** Searches, and puts the domain found in the cart. */
async function pickDomain() {
  const user = userEvent.setup();
  renderWithProviders(<DomainRegistrationClient />);
  await user.type(screen.getByTestId('domain-search-input'), 'getacme{Enter}');
  const row = await screen.findByTestId('domain-result-getacme.com');
  await user.click(within(row).getByRole('button'));
  return user;
}

/** The page says that it redirects for a second before it does. */
const REDIRECT = { timeout: 3000 };
const pay = () => screen.getAllByRole('button', { name: tr.proceedToPayment })[0]!;
const renewsAt = (price: string) => tr.renewsAt.replace('{price}', price);

beforeEach(() => {
  vi.clearAllMocks();
  env.domains.checkout.mockReset();
  env.domains.checkout.mockResolvedValue({ data: { checkoutUrl: 'https://mollie.test/pay/1' } });
});

describe('DomainRegistrationClient', () => {
  it('shows private people prices including VAT and pays exactly that total', async () => {
    env.domains.search.mockResolvedValue({ data: [privateRow(1331)] });
    const user = await pickDomain();
    expect(screen.getAllByText('€13.31').length).toBeGreaterThan(0);
    expect(screen.getAllByText(renewsAt('€18.15')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(tr.vatNoteIncluded).length).toBeGreaterThan(0);
    expect(screen.queryByText(`(${tr.exclVat})`)).not.toBeInTheDocument();

    await user.click(pay());
    await waitFor(() => expect(env.redirect).toHaveBeenCalledWith('https://mollie.test/pay/1'), REDIRECT);
    expect(env.domains.checkout).toHaveBeenCalledWith(
      expect.objectContaining({ domains: ['getacme.com'], expectedTotal: 1331 }),
    );
  });

  it('shows the new total when the price changed, and charges only after another click', async () => {
    env.domains.search.mockResolvedValue({ data: [privateRow(1331)] });
    env.domains.check.mockResolvedValue({ data: [privateRow(1309)] });
    env.domains.checkout.mockRejectedValueOnce(
      new ApiError('changed', 409, { error: { code: 'PRICE_CHANGED', message: 'changed' } }),
    );
    const user = await pickDomain();
    await user.click(pay());
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(tr.priceChanged));
    expect(env.redirect).not.toHaveBeenCalled();
    expect((await screen.findAllByText('€13.09')).length).toBeGreaterThan(0);

    await user.click(pay());
    await waitFor(() => expect(env.redirect).toHaveBeenCalled(), REDIRECT);
    expect(env.domains.checkout).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedTotal: 1309 }),
    );
  });

  it('drops a domain that was taken meanwhile, and says why when the new prices do not arrive', async () => {
    env.domains.search.mockResolvedValue({ data: [privateRow(1331)] });
    env.domains.checkout.mockRejectedValue(
      new ApiError('changed', 409, { error: { code: 'PRICE_CHANGED', message: 'changed' } }),
    );
    env.domains.check.mockRejectedValueOnce(new Error('offline'));
    const user = await pickDomain();
    await user.click(pay());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('changed'));
    expect(toast.info).not.toHaveBeenCalled();

    env.domains.check.mockResolvedValueOnce({ data: [{ ...privateRow(1331), available: false, price: null }] });
    await user.click(pay());
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(tr.priceChanged));
    // Nothing left to pay for.
    expect(pay()).toBeDisabled();
    expect(env.redirect).not.toHaveBeenCalled();
  });

  it('keeps prices before VAT for a workspace for work', async () => {
    env.domains.search.mockResolvedValue({ data: [result(1100)] });
    const user = await pickDomain();
    expect(screen.getAllByText(`(${tr.exclVat})`).length).toBeGreaterThan(0);
    expect(screen.queryByText(tr.inclVat)).not.toBeInTheDocument();
    await user.click(pay());
    await waitFor(() => expect(env.redirect).toHaveBeenCalled(), REDIRECT);
    expect(env.domains.checkout.mock.calls[0]![0]).not.toHaveProperty('expectedTotal');
  });
});
