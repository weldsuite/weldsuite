import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NewProduct } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const client = vi.hoisted(() => ({
  get: vi.fn(),
  getRaw: vi.fn(),
  post: vi.fn(),
  postForm: vi.fn(),
  postBinary: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const env = vi.hoisted(() => ({ allowed: true, toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('sonner', () => ({ toast: env.toast }));

import { ProductEditor } from './product-editor';

const product: NewProduct = {
  id: 'prod_1',
  name: 'Blue bowl',
  sku: 'BWL-1',
  barcode: null,
  description: 'A bowl.',
  price: 22.5,
  costPrice: 9,
  currency: 'EUR',
  margin: 51.6,
  usualMargin: 48.2,
  categoryId: 'cat_1',
  categoryName: 'Kitchen',
  vatCategory: 'standard',
  hsCode: '691110',
  imageUrl: null,
  sources: { name: 'list', price: 'like_others', hsCode: 'guess' },
  check: ['hsCode', 'image'],
};
const saved = vi.fn();

function show(change: Partial<NewProduct> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProductEditor product={{ ...product, ...change }} onSaved={saved} />
    </QueryClientProvider>,
  );
}

/** Types in a field and leaves it. */
function fillIn(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
  return field;
}

beforeEach(() => {
  env.allowed = true;
  env.toast.error.mockReset();
  saved.mockReset();
  client.patch.mockReset().mockResolvedValue({ data: { id: 'prod_1' } });
});

describe('a product filled in from a list', () => {
  it('says where each field came from and what to look at', () => {
    show();
    expect(screen.getByText('Please check: customs code, photo')).toBeInTheDocument();
    expect(screen.getByText('From the list')).toBeInTheDocument();
    expect(screen.getByText('Like your other products')).toBeInTheDocument();
    expect(screen.getByText('My guess, please check')).toBeInTheDocument();
    expect(screen.getByText('You keep 52%. On your other products like this you keep 48%.')).toBeInTheDocument();
    expect(screen.getByText('No photo yet')).toBeInTheDocument();
  });

  it('leaves out what is not known', () => {
    show({ sku: null, description: null, price: null, costPrice: null, margin: null, usualMargin: null, categoryName: null, vatCategory: null, hsCode: null, check: [], imageUrl: 'https://img.example/bowl.png' });
    for (const label of ['Price', 'What you pay', 'Article number', 'Text in the shop', 'Category', 'Customs code']) {
      expect(screen.getByLabelText(label)).toHaveValue('');
    }
    expect(screen.queryByText(/You keep/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Please check/)).not.toBeInTheDocument();
    expect(screen.queryByText('No photo yet')).not.toBeInTheDocument();
  });

  it('saves a change as soon as the field is left, and only a change', async () => {
    show();
    fireEvent.blur(screen.getByLabelText('Name'));
    fillIn('Name', 'Blue bowl ');
    expect(client.patch).not.toHaveBeenCalled();

    fillIn('Name', 'Deep blue bowl');
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(client.patch).toHaveBeenCalledExactlyOnceWith('/products/prod_1', { name: 'Deep blue bowl' });
    fireEvent.blur(screen.getByLabelText('Name'));
    expect(client.patch).toHaveBeenCalledTimes(1);
  });

  it('reads a price with a comma and sends it as a number', async () => {
    show();
    fillIn('Price', '19,95');
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/products/prod_1', { price: 19.95 }));
  });

  it('puts back a price that is not one, and one that was emptied', () => {
    show();
    expect(fillIn('Price', 'cheap')).toHaveValue('22.50');
    expect(fillIn('Price', '-4')).toHaveValue('22.50');
    expect(fillIn('Price', '')).toHaveValue('22.50');
    expect(client.patch).not.toHaveBeenCalled();
  });

  it('lets the cost price and the text be emptied, but not the name', async () => {
    show();
    fillIn('What you pay', '');
    await waitFor(() => expect(client.patch).toHaveBeenLastCalledWith('/products/prod_1', { costPrice: null }));
    fillIn('Text in the shop', '');
    await waitFor(() => expect(client.patch).toHaveBeenLastCalledWith('/products/prod_1', { description: '' }));
    expect(fillIn('Name', '  ')).toHaveValue('Blue bowl');
    expect(fillIn('Article number', '')).toHaveValue('BWL-1');
    expect(client.patch).toHaveBeenCalledTimes(2);
  });

  it('keeps the typed words and tries again when saving fails', async () => {
    client.patch.mockRejectedValueOnce(new Error('offline'));
    show();
    const field = fillIn('Barcode', '8712345678906');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('This could not be saved.'));
    expect(field).toHaveValue('8712345678906');
    expect(saved).not.toHaveBeenCalled();
    fireEvent.blur(field);
    await waitFor(() => expect(client.patch).toHaveBeenCalledTimes(2));
  });

  it('saves another VAT rate at once', async () => {
    show();
    screen.getByRole('combobox', { name: 'VAT' }).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(await screen.findByRole('option', { name: /^Reduced/ }));
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/products/prod_1', { vatCategory: 'reduced' }));
  });

  it('can only be read by someone who may not change products', () => {
    env.allowed = false;
    show();
    for (const label of ['Name', 'Price', 'What you pay', 'Text in the shop']) expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    expect(screen.getByRole('combobox', { name: 'VAT' })).toBeDisabled();
  });
});
