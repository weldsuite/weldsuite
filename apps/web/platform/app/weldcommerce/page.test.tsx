import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CommerceToday } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const env = vi.hoisted(() => ({ today: null as unknown, mobile: false, allowed: true }));

vi.mock('@/lib/i18n/provider', async () => (await import('./test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('./test/setup')).LinkStub }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { firstName: 'Sam' } }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => env.mobile }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-assistant/composer', () => ({ AskAgentComposer: () => null }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('./today/sections', () => ({ DoneSection: () => <p>done section</p>, QuestionCard: () => <p>question card</p> }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({ useCommerceToday: () => env.today }));

import CommerceTodayPage, { greetingFor } from './page';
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
  env.allowed = true;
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

  it('greets by the time of day', () => {
    const copy = { morning: 'morning', afternoon: 'afternoon', evening: 'evening' };
    expect([0, 11, 12, 17, 18, 23].map((hour) => greetingFor(hour, copy))).toEqual(['morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening']);
  });

  it('says what an offer would save, and where to see it', () => {
    const first = {
      id: 'o1',
      item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
      reason: 'expires' as const,
      units: 40,
      leftOver: 30,
      until: '2027-01-15',
    };
    env.today = loaded({ ...today, orders: null, newProducts: null, offer: { count: 1, first } });
    render(<CommerceTodayPage />);
    expect(screen.getByText('30 of Blue bowl will expire before they sell')).toBeInTheDocument();
    expect(screen.getByText('About 30 would be left on January 15.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the offer' })).toHaveAttribute('href', '/weldcommerce/discounts?tab=ideas');
  });

  it('says that nothing needs you, and shows what was done', () => {
    env.today = loaded({ ...today, yesterday: null, orders: null, newProducts: null, products: { couldDoBetter: 0 } });
    render(<CommerceTodayPage />);
    expect(screen.getByText('Nothing needs you right now.')).toBeInTheDocument();
    expect(screen.getByText('done section')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See why' })).not.toBeInTheDocument();
  });

  it('opens the lists when it is not known which one the products came from', () => {
    env.today = loaded({ ...today, orders: null, newProducts: { count: 1, source: null, batchId: null } });
    render(<CommerceTodayPage />);
    expect(screen.getByText('Filled in from your list. Read them before they go live.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Look at it' })).toHaveAttribute('href', '/weldcommerce/products/new-from-list');
  });

  it('offers no way to start to someone who may not add anything', () => {
    env.allowed = false;
    env.today = loaded({ ...today, empty: true });
    render(<CommerceTodayPage />);
    expect(screen.getByText('Start your shop')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add your first product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Set up a sales channel' })).not.toBeInTheDocument();
  });
});
