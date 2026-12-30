import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ start: vi.fn() }));
const row = vi.hoisted(() => ({
  id: 'o1',
  item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
  reason: 'stands_still' as const,
  units: 40,
  leftOver: 30,
  until: '2027-01-15',
}));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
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
  useOfferIdeas: () => ({ data: [row], isPending: false, isError: false }),
  useOfferIdea: () => ({
    data: {
      ...row,
      currency: 'EUR',
      price: 10,
      cost: 4,
      perDay: 1,
      neededPerDay: 2,
      earlier: null,
      options: [
        { code: 'nothing', percent: 0, sold: 10, leftOver: 30, unitPrice: 10, earned: -60, best: false },
        { code: 'discount', percent: 20, sold: 30, leftOver: 10, unitPrice: 8, earned: 80, best: true },
      ],
    },
    isError: false,
  }),
  useStartOffer: () => ({ mutate: env.start, isPending: false }),
  useDismissOffer: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { OfferIdeas } from './offer-ideas';

describe('offer ideas', () => {
  it('compares the options and starts the chosen one only on a press', async () => {
    render(<OfferIdeas />);
    expect(screen.getByRole('button', { name: /20% off until/ })).toHaveAttribute('aria-pressed', 'true');
    expect(env.start).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Start the offer' }));
    expect(env.start).toHaveBeenCalledWith({ id: 'o1', input: { percent: 20, until: '2027-01-15' } }, expect.anything());
  });
});
