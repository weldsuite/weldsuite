import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ answer: vi.fn(), questions: [] as unknown[] }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), useObjectPanelUrlSync: () => undefined }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@/contexts/compose-context', () => ({ useComposeSafe: () => null }));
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
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useOrdersNow: () => ({
    data: {
      pages: [
        {
          data: [
            {
              id: 'ord_1',
              orderNumber: '1001',
              customerName: 'Acme',
              city: null,
              business: true,
              channelName: 'Web',
              source: null,
              total: 50,
              currency: 'EUR',
              createdAt: '2026-12-01T10:00:00Z',
              now: { code: 'ready_to_pick' },
              waits: false,
            },
          ],
        },
      ],
    },
    isPending: false,
    isError: false,
    hasNextPage: false,
  }),
  useOrderNowCounts: () => ({ data: { open: 1, waiting: 1 } }),
  useOrderQuestions: () => ({ data: env.questions }),
  useAnswerOrderQuestion: () => ({ mutate: env.answer, isPending: false }),
  useReadOrderAnswer: () => ({ mutate: vi.fn(), isPending: false }),
  useCustomerMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { OrdersNow } from './orders-now';

const props = { view: null, search: '', onView: vi.fn(), onSearch: vi.fn() };

beforeEach(() => {
  env.answer.mockReset();
  env.questions = [
    {
      kind: 'payment_failed',
      id: 'q1',
      orderId: 'ord_1',
      orderNumber: '1001',
      customerName: 'Acme',
      customerEmail: null,
      total: 50,
      currency: 'EUR',
      since: '2026-12-01T10:00:00Z',
      mine: true,
      failedAt: null,
      linkSentAt: null,
    },
  ];
});

describe('WeldCommerce orders, what happens now', () => {
  it('lists each order with what happens to it', () => {
    render(<OrdersNow {...props} />);
    expect(screen.getByText('1001')).toBeInTheDocument();
    expect(screen.getAllByText('Ready to be picked').length).toBeGreaterThan(0);
  });

  it('answers the question over the list only on a press', async () => {
    render(<OrdersNow {...props} />);
    expect(env.answer).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(env.answer).toHaveBeenCalledWith({ id: 'q1', input: { how: 'send_link' } }, expect.anything());
  });
});
