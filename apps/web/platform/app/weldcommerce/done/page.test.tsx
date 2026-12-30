import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ undo: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../test/setup')).LinkStub }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  useCommerceDone: () => ({
    data: {
      pages: [
        {
          sinceYesterday: 1,
          hasMore: false,
          items: [
            {
              id: 'd1',
              what: 'sent_payment_link',
              why: 'payment_failed',
              params: { customer: 'Acme', orderNumber: '1001' },
              entityType: null,
              entityId: null,
              at: '2026-12-30T08:00:00Z',
              canUndo: true,
              undone: false,
            },
          ],
        },
      ],
    },
    isPending: false,
    isError: false,
    hasNextPage: false,
  }),
  useUndoCommerceDone: () => ({ mutate: env.undo, isPending: false }),
}));

import CommerceDonePage from './page';

describe('WeldCommerce done for you', () => {
  it('says what was done and why, and takes it back', async () => {
    render(<CommerceDonePage />);
    expect(screen.getByText('Sent Acme a new link to pay')).toBeInTheDocument();
    expect(screen.getByText('The payment failed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(env.undo).toHaveBeenCalledWith('d1', expect.anything());
  });
});
