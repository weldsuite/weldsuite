/** Today: which work it puts first, where each thing leads, and what was done without asking. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { StashDone, StashToday } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  user: { firstName: 'Sam' } as { firstName?: string } | null,
  api: { today: vi.fn(), undo: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: env.user }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));
vi.mock('@/components/app-assistant/composer', () => ({ AskAgentComposer: ({ placeholder }: { placeholder: string }) => <input aria-label={placeholder} /> }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import TodayPage, { greetingFor } from './page';

const quiet: StashToday = {
  shipping: { toPick: 0, toPack: 0, rounds: 0, minutes: 0 },
  buying: null,
  questions: { count: 0, first: null },
  deliveries: [],
  done: { count: 0, latest: [] },
  empty: false,
};

function product(id: string, name: string, daysLeft: number) {
  return { productId: id, variantId: null, name, sku: null, imageUrl: null, daysLeft };
}

function done(id: string, over: Partial<StashDone> = {}): StashDone {
  return { id, what: 'oldest_first', why: 'expiry_rule', params: { count: 2 }, entityType: null, entityId: null, at: '2026-12-29T09:00:00Z', canUndo: true, undone: false, ...over };
}

async function open(today: Partial<StashToday> = {}) {
  env.api.today.mockResolvedValue({ data: { ...quiet, ...today } });
  renderWithProviders(<TodayPage />);
  await screen.findByRole('heading', { level: 1 });
}

const workTitles = () => screen.queryAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

beforeEach(() => {
  env.denied = new Set();
  env.user = { firstName: 'Sam' };
  env.api.today.mockReset();
  env.api.undo.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('greetingFor', () => {
  it('greets by the hour of the day', () => {
    const copy = { morning: 'm', afternoon: 'a', evening: 'e' };
    expect([0, 11, 12, 17, 18, 23].map((hour) => greetingFor(hour, copy))).toEqual(['m', 'm', 'a', 'a', 'e', 'e']);
  });
});

describe('Today', () => {
  it('says that nothing waits when nothing does', async () => {
    await open();
    expect(screen.getByText('Nothing is waiting for you.')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is urgent right now/)).toBeInTheDocument();
    expect(screen.getByText('I did nothing on my own since yesterday.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See all' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/, Sam$/);
  });

  it('greets without a name when there is none, and leaves out what a person may not see', async () => {
    env.user = null;
    await open({ shipping: null, questions: null });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Good (morning|afternoon|evening)$/);
    expect(workTitles()).toEqual([]);
  });

  it('puts buying first, naming what is sold out and what follows it', async () => {
    await open({
      buying: { products: 2, suppliers: 1, total: 480, currency: 'EUR', soonest: [product('p1', 'Slate mug', 0), product('p2', 'Blue bowl', 5)] },
      shipping: { toPick: 4, toPack: 1, rounds: 2, minutes: 12 },
    });
    expect(workTitles()).toEqual(['Order today, or Blue bowl runs out too', '4 orders are ready to pick', '1 order waits to be packed']);
    expect(screen.getByText('Slate mug is already sold out. I suggest orders for 2 products at 1 supplier, €480.00 in all. They wait for your yes.')).toBeInTheDocument();
    expect(screen.getByLabelText('Days of stock left, soonest first')).toHaveTextContent('Slate mug0 daysBlue bowl5 days');
    expect(screen.getByText('4 orders can go out now. 2 products need an order.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go through the orders' })).toHaveAttribute('href', '/weldstash/buying');
    expect(screen.getByText('2 rounds, about 12 minutes. The shortest walk comes first.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start picking' })).toHaveAttribute('href', '/weldstash/shipping');
    expect(screen.getByRole('link', { name: 'Start packing' })).toHaveAttribute('href', '/weldstash/packing');
  });

  it('names the one product to order when nothing is sold out yet', async () => {
    await open({ buying: { products: 1, suppliers: 1, total: 96, currency: 'EUR', soonest: [product('p1', 'Slate mug', 3)] } });
    expect(workTitles()).toEqual(['Order Slate mug today']);
    expect(screen.getByText('I suggest one order at 1 supplier, €96.00 in all. It waits for your yes.')).toBeInTheDocument();
  });

  it('does not ask to order when the planner found nothing', async () => {
    await open({ buying: { products: 0, suppliers: 0, total: 0, currency: 'EUR', soonest: [] } });
    expect(workTitles()).toEqual([]);
    expect(screen.getByText('Nothing is waiting for you.')).toBeInTheDocument();
  });

  it('leads to the questions, quoting the first', async () => {
    await open({
      questions: {
        count: 2,
        first: {
          id: 'q1', kind: 'late_delivery', area: 'buying', item: null, since: '2026-12-28T09:00:00Z', mine: true, purchaseOrderId: 'po_1', poNumber: 'PO-7',
          supplierName: 'Atelier Noord', supplierEmail: null, expectedDate: '2026-12-27', daysLate: 3, runsOut: [],
        },
      },
    });
    expect(workTitles()).toEqual(['2 questions about your stock']);
    expect(screen.getByText('The first: Atelier Noord is 3 days late with order PO-7. What now?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Answer 2 questions' })).toHaveAttribute('href', '/weldstash/questions');
  });

  it('counts the questions also when none is quoted', async () => {
    await open({ questions: { count: 1, first: null } });
    expect(workTitles()).toEqual(['1 question about your stock']);
    expect(screen.queryByText(/The first:/)).not.toBeInTheDocument();
  });

  it('tells a delivery of today from a late one, and what is in it', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    await open({
      deliveries: [
        {
          id: 'po_1', poNumber: 'PO-7', supplierName: 'Atelier Noord', expectedDate: today, units: 90,
          lines: [{ name: 'Slate mug', quantity: 40 }, { name: 'Blue bowl', quantity: 30 }, { name: 'Tray', quantity: 10 }, { name: 'Vase', quantity: 10 }],
        },
        { id: 'po_2', poNumber: 'PO-8', supplierName: null, expectedDate: '2026-01-05', units: 12, lines: [] },
      ],
    });
    expect(workTitles()).toEqual(['Atelier Noord delivers today', 'A supplier should have delivered on January 5']);
    expect(screen.getByText('40 Slate mug, 30 Blue bowl, and 2 more, order PO-7')).toBeInTheDocument();
    expect(screen.getByText('12 pieces, order PO-8')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Receive it' }).map((link) => link.getAttribute('href'))).toEqual([
      '/weldstash/receive?order=po_1',
      '/weldstash/receive?order=po_2',
    ]);
  });

  it('takes back what was done without asking', async () => {
    env.api.undo.mockResolvedValue({ data: { id: 'done_1' } });
    await open({ done: { count: 2, latest: [done('done_1'), done('done_2', { what: 'moved_bin', why: 'you_said', params: { product: 'Tray' }, undone: true })] } });
    expect(screen.getByText('I did 2 things since yesterday')).toBeInTheDocument();
    expect(screen.getByText('Moved Tray')).toBeInTheDocument();
    expect(screen.getByText('Undone')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/weldstash/done');
    // The one already taken back has no button.
    await userEvent.setup().click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Taken back'));
    expect(env.api.undo).toHaveBeenCalledWith('done_1');
  });

  it('says why something could not be taken back', async () => {
    env.api.undo.mockRejectedValue(new Error('It was already shipped'));
    await open({ done: { count: 1, latest: [done('done_1')] } });
    await userEvent.setup().click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not take it back', { description: 'It was already shipped' }));
  });

  it('offers no undo to a person who may only look', async () => {
    env.denied = new Set(['inventory:update']);
    await open({ done: { count: 1, latest: [done('done_1')] } });
    expect(screen.getByText('Sent 2 pick lists to the oldest stock first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
  });

  it('shows a new workspace how to start, with only what the person may add', async () => {
    env.denied = new Set(['products:create']);
    await open({ empty: true });
    expect(screen.getByText('Let us set up your stock')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a warehouse' }).getAttribute('href')).toMatch(/^\/weldstash\/warehouses\?/);
    expect(screen.queryByRole('link', { name: 'Add a product' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing is urgent/)).not.toBeInTheDocument();
  });

  it('offers a new workspace its first product too', async () => {
    env.denied = new Set(['warehouses:create']);
    await open({ empty: true });
    expect(screen.queryByRole('link', { name: 'Add a warehouse' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a product' }).getAttribute('href')).toMatch(/^\/weldstash\/products\?/);
  });

  it('says that it could not load, and tries again', async () => {
    env.api.today.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: quiet });
    renderWithProviders(<TodayPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('I could not load this. Try again.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing is waiting for you.')).toBeInTheDocument();
  });
});
