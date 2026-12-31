import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), useObjectPanelUrlSync: () => undefined }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@/app/weldstash/products/components/product-dialog', () => ({ ProductDialog: () => null }));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useDeleteWeldstashProduct: () => ({ mutateAsync: vi.fn() }),
  useWeldstashProduct: () => ({ data: undefined }),
  useUpdateWeldstashProduct: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useProductHelpSummary: () => ({ data: { all: 1, better: 1, draft: 0, help: { no_photo: 1 } } }),
  useProductsHelp: () => ({
    data: {
      pages: [
        {
          data: [
            {
              item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
              categoryName: 'Kitchen',
              status: 'active',
              price: 10,
              currency: 'EUR',
              margin: 42,
              free: null,
              sold30: 3,
              channels: [],
              help: 'no_photo',
            },
          ],
        },
      ],
    },
    isPending: false,
    isError: false,
    hasNextPage: false,
  }),
}));

import { ProductsHelp } from './products-help';

describe('WeldCommerce products', () => {
  it('shows what you keep and what would help, and why products could do better', () => {
    render(<ProductsHelp view="all" search="" onSearch={vi.fn()} />);
    expect(screen.getByText('42%')).toBeInTheDocument();
    expect(screen.getByText('1 product could sell better')).toBeInTheDocument();
    expect(screen.getByText('1 has no photo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add from photo or list' })).toHaveAttribute('href', '/weldcommerce/products/new-from-list');
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();
  });
});
