import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CommerceToday } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const env = vi.hoisted(() => ({ today: null as unknown, mobile: false }));

vi.mock('@/lib/i18n/provider', async () => (await import('./test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('./test/setup')).LinkStub }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { firstName: 'Sam' } }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => env.mobile }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/components/app-assistant/composer', () => ({ AskAgentComposer: () => null }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('./today/sections', () => ({ DoneSection: () => <p>done section</p>, QuestionCard: () => <p>question card</p> }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({ useCommerceToday: () => env.today }));

import CommerceTodayPage from './page';
import { loaded } from './test/setup';

const today: CommerceToday = {
  yesterday: { revenue: 1200, orders: 3, currency: 'EUR', usual: 'normal' },
  lastWeek: 'lower',
  orders: {
    waiting: 2,
    goingOut: 4,
    first: {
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
  },
  newProducts: { count: 2, source: 'a price list', batchId: 'b1' },
  offer: null,
  products: { couldDoBetter: 5 },
  done: { count: 0, latest: [] },
  empty: false,
};

beforeEach(() => {
  env.mobile = false;
  env.today = loaded(today);
});

describe('WeldCommerce Today', () => {
  it('greets, says what came in and lists what is ready', () => {
    render(<CommerceTodayPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sam');
    expect(screen.getByText('2 orders wait for you')).toBeInTheDocument();
    expect(screen.getByText('2 new products are ready for the shop')).toBeInTheDocument();
    expect(screen.getByText('5 products could sell better')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Look at the 2 orders' })).toHaveAttribute('href', '/weldcommerce/orders?view=waiting');
    expect(screen.getByRole('link', { name: 'See why' })).toHaveAttribute('href', '/weldcommerce/analytics?ask=last_week');
  });

  it('answers the first question in place on a phone', () => {
    env.mobile = true;
    render(<CommerceTodayPage />);
    expect(screen.getByText('question card')).toBeInTheDocument();
    expect(screen.queryByText('2 orders wait for you')).not.toBeInTheDocument();
  });

  it('shows how to start a shop without products', () => {
    env.today = loaded({ ...today, empty: true, yesterday: null });
    render(<CommerceTodayPage />);
    expect(screen.getByText('Start your shop')).toBeInTheDocument();
  });

  it('offers to try again when it cannot be loaded', () => {
    env.today = { data: undefined, isError: true, refetch: () => undefined };
    render(<CommerceTodayPage />);
    expect(screen.getByText('Today could not be loaded.')).toBeInTheDocument();
  });
});
