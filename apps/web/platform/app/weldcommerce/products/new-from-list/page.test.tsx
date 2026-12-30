import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ answer: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({
  Link: (await import('../../test/setup')).LinkStub,
  useRouter: () => ({ push: vi.fn() }),
  useParams: () => ({ batchId: 'b1' }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('./product-editor', () => ({ ProductEditor: ({ product }: { product: { name: string } }) => <p>editing {product.name}</p> }));
vi.mock('@/components/weldagent/work/lead-island', () => ({
  LeadIsland: ({ actions }: { actions: { label: string; onSelect: () => void }[] }) => (
    <div>
      {actions.map((action) => (
        <button key={action.label} type="button" onClick={action.onSelect}>
          {action.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useCreateNewProducts: () => ({ mutate: vi.fn(), isPending: false }),
  useNewProductBatches: () => ({ data: [] }),
  useNewProductBatch: () => ({
    data: {
      id: 'b1',
      source: 'list.pdf',
      at: '2026-12-01T10:00:00Z',
      known: [],
      repeated: 0,
      products: [
        { id: 'prod_1', name: 'Blue bowl', imageUrl: null },
        { id: 'prod_2', name: 'Red cup', imageUrl: null },
      ],
    },
    isError: false,
    refetch: vi.fn(),
  }),
  useAnswerNewProduct: () => ({ mutate: env.answer, mutateAsync: env.answer, isPending: false }),
  useRewriteProduct: () => ({ mutate: vi.fn(), isPending: false }),
}));

import NewProductsFromListPage from './page';

describe('new products from a list', () => {
  it('publishes one only on a press', async () => {
    render(<NewProductsFromListPage />);
    expect(screen.getByText('editing Blue bowl')).toBeInTheDocument();
    expect(env.answer).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, next one' }));
    expect(env.answer).toHaveBeenCalledWith({ batchId: 'b1', productId: 'prod_1', how: 'publish' }, expect.anything());
  });

  it('asks before accepting all of them', async () => {
    env.answer.mockReset();
    render(<NewProductsFromListPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Accept all 2' }));
    expect(screen.getByText('Put all 2 products in the shop?')).toBeInTheDocument();
    expect(env.answer).not.toHaveBeenCalled();
  });
});
