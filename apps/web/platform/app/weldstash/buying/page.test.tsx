/** Buying: what is suggested and why, choosing a supplier, and the draft orders that are made. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { BuyingChoice, BuyingLine, BuyingOption, BuyingSupplier, StashBuying } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  api: { buying: vi.fn(), chooseSupplier: vi.fn(), keepSupplier: vi.fn() },
  createPurchaseOrders: vi.fn(),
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
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: env.api, replenishment: { createPurchaseOrders: env.createPurchaseOrders } }),
}));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import BuyingPage from './page';

const work = en.common.ai.work;
const item = (name: string, sku: string | null = null) => ({ productId: name, variantId: null, name, sku, imageUrl: null });

function line(planId: string, name: string, over: Partial<BuyingLine> = {}): BuyingLine {
  return {
    planId, item: item(name), onHand: 3, perDay: 2, runsOutOn: '2099-01-05', quantity: 96, minOrderQty: null, orderMultiple: null, unitCost: 2, enoughForDays: 48,
    arrivesOn: '2099-01-04', gapDays: -1, ...over,
  };
}
function supplier(id: string, name: string, lines: BuyingLine[], over: Partial<BuyingSupplier> = {}): BuyingSupplier {
  return { supplierId: id, name, currency: 'EUR', promisedDays: null, actualDays: null, minimumOrderValue: null, lines, ...over };
}
const option = (name: string, over: Partial<BuyingOption> = {}): BuyingOption => ({
  productSupplierId: `ps_${name}`, supplierId: `sup_${name}`, supplierName: name, unitCost: 2, currency: 'EUR', days: 5, minOrderQty: null, soldOutDays: 0, ...over,
});
const choice = (over: Partial<BuyingChoice> = {}): BuyingChoice => ({
  planId: 'plan_1', item: item('Slate mug'), current: option('Noord'), other: option('Zuid', { unitCost: 1.5, days: 9, minOrderQty: 50, soldOutDays: 4 }), reason: 'cheaper', ...over,
});

const base: StashBuying = {
  suppliers: [supplier('sup_1', 'Atelier Noord', [line('plan_1', 'Slate mug'), line('plan_2', 'Blue bowl', { quantity: 10, unitCost: 3 })])],
  withoutSupplier: [],
  choice: null,
  canWait: { count: 0, soonest: [] },
  plannedAt: '2026-12-30T04:00:00Z',
  enabled: true,
};
const nothing: Partial<StashBuying> = { suppliers: [] };

async function open(over: Partial<StashBuying> = {}) {
  env.api.buying.mockResolvedValue({ data: { ...base, ...over } });
  renderWithProviders(<BuyingPage />);
  await screen.findByRole('navigation', { name: 'Sections' });
  return userEvent.setup();
}

const island = () => within(screen.getByTestId('work-lead'));
const quantityOf = (name: string) => screen.getByRole('spinbutton', { name: `Quantity of ${name}` });
const say = async (user: ReturnType<typeof userEvent.setup>, text: string) => user.type(screen.getByRole('textbox', { name: work.say }), `${text}{Enter}`);

beforeEach(() => {
  env.denied = new Set();
  Object.values(env.api).forEach((call) => call.mockReset());
  env.createPurchaseOrders.mockReset().mockResolvedValue({ data: { purchaseOrders: [{ id: 'po_1', poNumber: 'PO-7' }], skipped: [] } });
  toast.error.mockReset();
});

describe('the suggestions', () => {
  it('say why each line is there and when it runs out', async () => {
    await open({
      suppliers: [
        supplier('sup_1', 'Atelier Noord', [
          line('a', 'before', { item: item('before', 'SKU-B') }),
          line('b', 'late', { gapDays: 6, runsOutOn: '2026-01-01', enoughForDays: null, orderMultiple: 12, minOrderQty: 24 }),
          line('c', 'unknown', { gapDays: null, runsOutOn: null, unitCost: null, orderMultiple: 1, minOrderQty: 1 }),
        ]),
      ],
    });
    const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) });
    expect(row('before')).toHaveTextContent('Arrives 1 day before you run out, enough for 48 days');
    expect(row('before')).toHaveTextContent('SKU-B');
    expect(row('before')).toHaveTextContent('January 5');
    expect(row('late')).toHaveTextContent('You are sold out for 6 days, in packs of 12, at least 24');
    expect(row('late')).toHaveTextContent('Sold out');
    expect(row('unknown')).toHaveTextContent('Expect it around January 4, enough for 48 days');
    expect(row('unknown')).toHaveTextContent('Not in sight');
    expect(within(row('unknown')).getByRole('cell', { name: '—' })).toBeInTheDocument();
  });

  it('say what a supplier promises, takes and asks at least', async () => {
    await open({
      suppliers: [
        supplier('s1', 'Slow', [line('a', 'A')], { promisedDays: 5, actualDays: 7, minimumOrderValue: 500 }),
        supplier('s2', 'Quick', [line('b', 'B')], { promisedDays: 1, actualDays: 1, minimumOrderValue: 100 }),
      ],
    });
    expect(screen.getByText('Says 5 days, takes 7 · Below the smallest order of €500.00')).toBeInTheDocument();
    expect(screen.getByText('Delivers in 1 day · At least €100.00')).toBeInTheDocument();
    expect(island().getByText('Make 2 orders, €384.00 together?')).toBeInTheDocument();
  });

  it('add up nothing over two currencies', async () => {
    await open({ suppliers: [supplier('s1', 'Noord', [line('a', 'A')]), supplier('s2', 'London', [line('b', 'B')], { currency: 'GBP' })] });
    expect(island().queryByText(/together/)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'London' })).toHaveTextContent('£192.00 together');
  });

  it('list what nobody supplies, and what can wait', async () => {
    const user = await open({
      withoutSupplier: [line('x', 'Vase', { unitCost: 4 })],
      canWait: {
        count: 3,
        soonest: [
          { item: item('Tray'), onHand: 40, perDay: 1, runsOutOn: '2099-02-20', orderAround: '2099-02-01' },
          { item: item('Lamp'), onHand: 40, perDay: 1, runsOutOn: '2099-03-01', orderAround: null },
          { item: item('Rug'), onHand: 40, perDay: 0, runsOutOn: null, orderAround: null },
        ],
      },
    });
    const orphans = screen.getByRole('region', { name: 'No supplier yet' });
    expect(within(orphans).getByRole('spinbutton', { name: 'Quantity of Vase' })).toBeDisabled();
    expect(within(orphans).getByRole('link', { name: 'Set a supplier' })).toHaveAttribute('href', '/weldstash/suppliers');
    const wait = screen.getByRole('region', { name: 'Can wait' });
    expect(wait).toHaveTextContent('3 products have enough for now');
    expect(wait).not.toHaveTextContent('Tray');
    await user.click(within(wait).getByRole('button', { name: 'Show them' }));
    expect(within(wait).getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
      'TrayI will bring it up around February 1',
      'LampRuns out: March 1',
      'RugLooks fine for now',
    ]);
  });
});

describe('changing a quantity', () => {
  it('counts the change in the total, and sends it with the order', async () => {
    const user = await open();
    await user.clear(quantityOf('Slate mug'));
    // An empty field keeps the last number until something is typed.
    expect(island().getByText('Make one order, €222.00?')).toBeInTheDocument();
    await user.type(quantityOf('Slate mug'), '100');
    expect(island().getByText('Make one order, €230.00?')).toBeInTheDocument();
    await user.click(island().getByRole('button', { name: 'Yes, make the order' }));
    expect(await screen.findByText('I made one draft order.')).toBeInTheDocument();
    expect(env.createPurchaseOrders).toHaveBeenCalledWith({ planIds: ['plan_1', 'plan_2'], quantities: { plan_1: 100, plan_2: 10 } });
    expect(screen.getByRole('link', { name: 'Open PO-7' })).toHaveAttribute('href', '/weldstash/purchase-orders/po_1');
  });

  it('shows the kept number again when the field is left empty', async () => {
    const user = await open();
    await user.clear(quantityOf('Slate mug'));
    expect(quantityOf('Slate mug')).toHaveValue(null);
    await user.tab();
    expect(quantityOf('Slate mug')).toHaveValue(96);
  });

  it('listens to a number for the line in focus, and to nothing else', async () => {
    const user = await open();
    await say(user, 'make it 120');
    expect(quantityOf('Slate mug')).toHaveValue(120);
    expect(island().getByRole('status')).toHaveTextContent('Slate mug. Changed to 120');
    await user.click(quantityOf('Blue bowl'));
    await say(user, '1,200 please');
    expect(quantityOf('Blue bowl')).toHaveValue(1200);
    for (const words of ['fewer', '0']) {
      await say(user, words);
      expect(island().getByRole('status')).toHaveTextContent('I only read numbers here. Change the quantity in the list.');
      expect(quantityOf('Blue bowl')).toHaveValue(1200);
    }
  });
});

describe('making the orders', () => {
  it('says how many were made and what was left out', async () => {
    env.createPurchaseOrders.mockResolvedValue({ data: { purchaseOrders: [{ id: 'po_1', poNumber: 'PO-7' }, { id: 'po_2', poNumber: 'PO-8' }], skipped: [{ planId: 'plan_2', reason: 'x' }] } });
    const user = await open();
    await user.click(island().getByRole('button', { name: 'Yes, make the order' }));
    expect(await screen.findByText('I made 2 draft orders.')).toBeInTheDocument();
    expect(screen.getByText('Open them to check and send them. 1 line was left out.')).toBeInTheDocument();
  });

  it('says why they were not made', async () => {
    env.createPurchaseOrders.mockRejectedValue(new Error('A plan changed'));
    const user = await open();
    await user.click(island().getByRole('button', { name: 'Yes, make the order' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That did not work', { description: 'A plan changed' }));
  });

  it('only shows the suggestions to a person who may not order', async () => {
    env.denied = new Set(['purchase_orders:create']);
    await open();
    expect(quantityOf('Slate mug')).toBeDisabled();
    expect(screen.queryByTestId('work-lead')).not.toBeInTheDocument();
  });
});

describe('another supplier', () => {
  it('is asked about first, and used on a press', async () => {
    env.api.chooseSupplier.mockResolvedValue({ data: base });
    const user = await open({ choice: choice() });
    expect(island().getByText('Buy Slate mug from Zuid this time?')).toBeInTheDocument();
    expect(island().getByText('Zuid is €0.50 cheaper each, but needs 9 days and at least 50. You would be sold out for 4 days.')).toBeInTheDocument();
    await user.click(island().getByRole('button', { name: 'Buy from Zuid' }));
    expect(await island().findByRole('button', { name: 'Yes, make the order' })).toBeInTheDocument();
    expect(env.api.chooseSupplier).toHaveBeenCalledWith({ planId: 'plan_1', productSupplierId: 'ps_Zuid' });
  });

  it('can be turned down', async () => {
    env.api.keepSupplier.mockResolvedValue({ data: base });
    const user = await open({ choice: choice({ other: option('Zuid', { unitCost: 1.5, days: 9 }) }) });
    expect(island().getByText('Zuid is €0.50 cheaper each, but needs 9 days.')).toBeInTheDocument();
    await user.click(island().getByRole('button', { name: 'Keep Noord' }));
    expect(await island().findByRole('button', { name: 'Yes, make the order' })).toBeInTheDocument();
    expect(env.api.keepSupplier).toHaveBeenCalledWith({ planId: 'plan_1' });
  });

  it('says when it is sooner, and why choosing it failed', async () => {
    env.api.chooseSupplier.mockRejectedValue(new Error('No longer offered'));
    const user = await open({ choice: choice({ reason: 'sooner', other: option('Zuid', { days: 2 }) }) });
    expect(island().getByText('Zuid can bring it sooner, in 2 days.')).toBeInTheDocument();
    await user.click(island().getByRole('button', { name: 'Buy from Zuid' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That did not work', { description: 'No longer offered' }));
  });

  it('is not asked of a person who may not change the stock', async () => {
    env.denied = new Set(['inventory:update']);
    await open({ choice: choice() });
    expect(island().getByRole('button', { name: 'Yes, make the order' })).toBeInTheDocument();
  });
});

describe('nothing to order', () => {
  it('says that all is well', async () => {
    await open(nothing);
    expect(screen.getByText('Everything you sell has enough for now.')).toBeInTheDocument();
  });

  it('says that nothing was planned yet', async () => {
    await open({ ...nothing, plannedAt: null });
    expect(screen.getByText('I have not planned yet')).toBeInTheDocument();
  });

  it('leads a person who may to the setting that turns it on', async () => {
    await open({ ...nothing, enabled: false });
    expect(screen.getByText('I do not plan your buying yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn it on' })).toHaveAttribute('href', '/settings/apps/weldstash');
  });

  it('leaves that out for everyone else', async () => {
    env.denied = new Set(['inventory:manage']);
    await open({ ...nothing, enabled: false });
    expect(screen.queryByRole('link', { name: 'Turn it on' })).not.toBeInTheDocument();
  });
});
