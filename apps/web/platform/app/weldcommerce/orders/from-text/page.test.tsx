import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OrderIdea } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { nextQuestion, segments, toDraft, toOrderInput } from './model';

const env = vi.hoisted(() => ({ read: vi.fn(), place: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/components/objects/_shared/record-selection-modal', () => ({ RecordSelectionModal: () => null }));
vi.mock('@/components/weldagent/work/lead-island', () => ({
  LeadIsland: ({ headline, actions }: { headline: string; actions: { label: string; onSelect: () => void }[] }) => (
    <div>
      <p>{headline}</p>
      {actions.map((action) => (
        <button key={action.label} type="button" onClick={action.onSelect}>
          {action.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('@/hooks/queries/use-commerce-orders-queries', () => ({ useCreateCommerceOrder: () => ({ mutate: env.place, isPending: false }) }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useOrderIdea: () => ({ mutate: env.read, isPending: false, isError: false }),
  useChangeOrderIdea: () => ({ reset: () => {}, mutate: vi.fn(), isPending: false }),
}));

import OrderFromTextPage from './page';

const idea: OrderIdea = {
  sourceText: 'Hi, please send 4 blue bowls. Kim',
  customer: { kind: 'company', id: 'comp_1', name: 'Acme', email: null, paymentTermsDays: 14, open: null, creditLimit: null },
  customerCandidates: [],
  sender: { name: 'Kim', email: null },
  lines: [
    {
      quote: '4 blue bowls',
      item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
      candidates: [],
      sure: false,
      because: 'name',
      quantity: 4,
      unitPrice: 5,
      free: 10,
    },
  ],
  wantedBy: null,
  onInvoice: false,
  reference: null,
  note: null,
  currency: 'EUR',
};

describe('an order from an email', () => {
  it('asks what is not certain before it can be placed', () => {
    const draft = toDraft(idea);
    expect(nextQuestion(draft).kind).toBe('line');
    expect(nextQuestion({ ...draft, customer: null }).kind).toBe('customer');
    expect(segments(idea.sourceText, [{ key: 'line-0', quote: '4 blue bowls' }]).find((part) => part.mark)?.text).toBe('4 blue bowls');
    expect(toOrderInput(draft, null)).toMatchObject({
      companyId: 'comp_1',
      pricesIncludeTax: false,
      items: [{ productId: 'prod_1', quantity: 4, unitPrice: '5.00' }],
    });
  });

  it('reads the pasted words, then places the order after a yes', async () => {
    env.read.mockImplementation((_input: unknown, options: { onSuccess: (value: OrderIdea) => void }) => options.onSuccess(idea));
    render(<OrderFromTextPage />);
    await userEvent.type(screen.getByLabelText('What they sent'), idea.sourceText);
    await userEvent.click(screen.getByRole('button', { name: 'Read it' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    expect(env.place).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Place the order' }));
    expect(env.place).toHaveBeenCalledTimes(1);
  });
});
