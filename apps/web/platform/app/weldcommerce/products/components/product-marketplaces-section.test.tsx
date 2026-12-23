import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { ProductMarketplace, ProductMarketplaces } from '@weldsuite/app-api-client/schemas/product-marketplaces';

const env = vi.hoisted(() => ({
  query: { data: undefined as { data: unknown } | undefined, isLoading: false, error: null as unknown },
  status: { data: undefined as { data: unknown } | undefined, isLoading: false, error: null as unknown },
  statusCalls: [] as string[],
  publish: vi.fn(),
  remove: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
    <a href="/settings/integrations/bol" onClick={onClick}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-product-marketplaces-queries', () => ({
  useProductMarketplaces: () => env.query,
  useProductMarketplaceStatus: (_productId: string, connectionId: string) => {
    env.statusCalls.push(connectionId);
    return env.status;
  },
  usePublishToMarketplace: () => ({ mutateAsync: env.publish, isPending: false }),
  useRemoveFromMarketplace: () => ({ mutateAsync: env.remove, isPending: false }),
}));

import { ProductMarketplacesSection } from './product-marketplaces-section';

const t = en.commerce.marketplaces;

const listed: ProductMarketplace = {
  connectionId: 'cc_1',
  provider: 'bol',
  accountName: 'My bol shop',
  connectionStatus: 'active',
  listing: { id: 'l1', externalId: 'o1', price: '19.95', stock: 7, lastSyncedAt: '2026-12-01T10:00:00Z' },
};
const unlisted: ProductMarketplace = { ...listed, listing: null };

function setData(data: Partial<ProductMarketplaces>) {
  env.query = { data: { data: { ean: '8712345678906', blocker: null, marketplaces: [unlisted], ...data } }, isLoading: false, error: null };
}

function renderSection(props: Partial<Parameters<typeof ProductMarketplacesSection>[0]> = {}) {
  return render(<ProductMarketplacesSection productId="prod_1" productPrice="12.5" currency="EUR" canEdit {...props} />);
}

beforeEach(() => {
  setData({});
  env.status = { data: { data: { countries: [] } }, isLoading: false, error: null };
  env.statusCalls = [];
  env.publish.mockReset().mockResolvedValue({});
  env.remove.mockReset().mockResolvedValue(undefined);
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('ProductMarketplacesSection', () => {
  it('points to the integration page when no account is connected', () => {
    setData({ marketplaces: [] });
    renderSection();
    expect(screen.getByRole('link', { name: t.connectLink })).toBeInTheDocument();
  });

  it('publishes with the product price prefilled, accepting a comma', async () => {
    renderSection();
    const input = screen.getByLabelText(t.price);
    expect(input).toHaveValue('12.50');
    await userEvent.clear(input);
    await userEvent.type(input, '14,9');
    await userEvent.click(screen.getByRole('button', { name: t.publish }));
    await waitFor(() => expect(env.publish).toHaveBeenCalledWith({ productId: 'prod_1', connectionId: 'cc_1', price: '14.90' }));
    expect(toast.success).toHaveBeenCalledWith(t.published);
    expect(env.statusCalls).toEqual([]);
  });

  it('leaves the price empty for a product priced in another currency', () => {
    renderSection({ currency: 'USD' });
    expect(screen.getByLabelText(t.price)).toHaveValue('');
  });

  it('refuses a price outside what bol accepts', async () => {
    renderSection();
    const input = screen.getByLabelText(t.price);
    await userEvent.clear(input);
    await userEvent.type(input, '0.50');
    await userEvent.click(screen.getByRole('button', { name: t.publish }));
    expect(await screen.findByText(t.priceInvalid)).toBeInTheDocument();
    expect(env.publish).not.toHaveBeenCalled();
  });

  it("keeps bol's reason for refusing on screen", async () => {
    env.publish.mockRejectedValue(new Error('This EAN is unknown to bol'));
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: t.publish }));
    expect(await screen.findByText('This EAN is unknown to bol')).toBeInTheDocument();
  });

  it('shows the stock and why an offer is not for sale', () => {
    setData({ marketplaces: [listed] });
    env.status = {
      data: {
        data: {
          countries: [
            { countryCode: 'NL', forSale: true, reasons: [] },
            { countryCode: 'BE', forSale: false, reasons: [{ category: 'PRICE', code: 'P1', description: 'Price too high' }] },
          ],
        },
      },
      isLoading: false,
      error: null,
    };
    renderSection();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText(t.forSale)).toBeInTheDocument();
    expect(screen.getByText(t.notForSale)).toBeInTheDocument();
    expect(screen.getByText('Price too high')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.changePrice })).toBeInTheDocument();
  });

  it('removes the offer after a confirmation', async () => {
    setData({ marketplaces: [listed] });
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: t.remove }));
    expect(env.remove).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t.remove }));
    await waitFor(() => expect(env.remove).toHaveBeenCalledWith({ productId: 'prod_1', connectionId: 'cc_1' }));
  });

  it.each([
    ['NO_EAN', t.blockers.NO_EAN],
    ['INVALID_EAN', t.blockers.INVALID_EAN.replace('{ean}', '8712345678906')],
    ['HAS_VARIANTS', t.blockers.HAS_VARIANTS],
  ] as const)('explains %s and offers no price form', (blocker, message) => {
    setData({ blocker });
    renderSection();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.publish })).not.toBeInTheDocument();
  });

  it('offers no changes without the update permission', () => {
    setData({ marketplaces: [listed] });
    renderSection({ canEdit: false });
    expect(screen.queryByRole('button', { name: t.changePrice })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.remove })).not.toBeInTheDocument();
  });
});
