/** The main path of each of WeldStash's assistant screens, with the server mocked at its hooks. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  ai: true,
  search: '',
  params: {} as Record<string, string>,
  data: {} as Record<string, unknown>,
  calls: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useSearchParams: () => new URLSearchParams(env.search),
  useRouter: () => ({ push: env.push, replace: env.push }),
  useParams: () => env.params,
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { firstName: 'Sam' } }) }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => true, isModuleOffered: () => true }));
vi.mock('@/components/app-assistant/composer', () => ({
  AskAgentComposer: () => null,
  AssistantComposer: ({ onSubmit }: { onSubmit: (text: string) => void }) => <button onClick={() => onSubmit('why?')}>ask in words</button>,
}));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/hooks/queries/use-stash-assistant-queries', () => {
  const query = (key: string) => () => ({ data: env.data[key], isError: false, refetch: vi.fn() });
  const mutation = (key: string) => () => ({
    mutate: (input: unknown, options?: { onSuccess?: (result: unknown) => void }) => {
      env.calls(key, input);
      options?.onSuccess?.(env.data[`${key}Result`]);
    },
    mutateAsync: async (input: unknown) => env.calls(key, input),
    isPending: false,
    isError: false,
    data: env.data[`${key}Result`],
  });
  return {
    isStashAssistantAiAvailable: () => env.ai,
    useStashToday: query('today'),
    useStashDone: () => ({ data: env.data.done, isError: false, refetch: vi.fn() }),
    useUndoStashDone: mutation('undo'),
    useStashQuestions: query('questions'),
    useAnswerStashQuestion: mutation('answer'),
    useReadStashAnswer: mutation('read'),
    useStashMessageDraft: mutation('message'),
    useStashBuying: query('buying'),
    useChooseSupplier: mutation('choose'),
    useKeepSupplier: mutation('keep'),
    useInfiniteStashStock: () => ({ data: env.data.stock, isError: false, refetch: vi.fn() }),
    useStockAhead: query('ahead'),
    useStashRounds: query('rounds'),
    useStartRound: mutation('start'),
    useStashRound: query('walk'),
    useCancelRound: mutation('cancel'),
    useFinishRound: mutation('finish'),
    usePackingQueue: query('queue'),
    usePackingAdvice: query('advice'),
    useWarehouseMap: query('map'),
    useAnswerMove: mutation('move'),
    useCountIdeas: query('ideas'),
    useStartCount: mutation('startCount'),
    useCountRound: query('count'),
    useCountLine: mutation('countLine'),
    useReadSlip: mutation('slip'),
    useAskStash: mutation('ask'),
    useStashAssistantSettings: query('settings'),
    useUpdateStashAssistantSettings: mutation('saveSettings'),
  };
});
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashWarehouses: () => ({ data: { data: [] } }),
  useConfirmWeldstashPickItem: () => ({ mutateAsync: async (input: unknown) => env.calls('pick', input) }),
  usePackWeldstashPickList: () => ({ mutate: (id: string, options?: { onSuccess?: () => void }) => { env.calls('pack', id); options?.onSuccess?.(); } }),
  usePrintPackingSlip: () => ({ mutate: vi.fn() }),
  useShipWeldstashPickList: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-replenishment-queries', () => ({
  useCreatePurchaseOrdersFromPlans: () => ({
    mutate: (input: unknown, options?: { onSuccess?: (result: unknown) => void }) => {
      env.calls('order', input);
      options?.onSuccess?.({ purchaseOrders: [{ id: 'po_1', poNumber: 'PO-7' }], skipped: [] });
    },
    isPending: false,
  }),
}));
vi.mock('@/hooks/queries/use-purchasing-queries', () => ({
  useReceivePurchaseOrder: () => ({
    mutate: (input: unknown, options?: { onSuccess?: () => void }) => {
      env.calls('receive', input);
      options?.onSuccess?.();
    },
    isPending: false,
  }),
  usePurchaseOrder: () => ({ data: { poNumber: 'PO-7' } }),
  usePurchaseOrderLines: () => ({ data: env.data.lines, isError: false }),
}));
vi.mock('./shipping/components/create-labels-dialog', () => ({ CreateLabelsDialog: () => null }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import WarehousePage from './warehouse/page';
import AnalyticsPage from './analytics/page';
import BuyingPage from './buying/page';
import CountsPage from './counts/page';
import DonePage from './done/page';
import QuestionsPage from './questions/page';
import ReceivePage from './receive/page';
import RoundPage from './rounds/page';
import ShippingPage from './shipping/page';
import StockPage from './stock/page';
import TodayPage from './page';
import { PackingStation } from './packing/packing-station';

const item = { productId: 'prod_1', variantId: '', name: 'Slate mug', sku: 'MUG-1', imageUrl: null };
const difference = {
  id: 'count:1',
  kind: 'count_difference',
  area: 'stock',
  item,
  since: '2026-12-20T09:00:00Z',
  mine: true,
  locationCode: 'A-02-1',
  expected: 35,
  counted: 23,
  difference: -12,
  value: -48,
  currency: 'EUR',
  countedAt: '2026-12-20T09:00:00Z',
  countedByName: 'Joris',
  movedSince: null,
};

beforeEach(() => {
  env.denied = new Set();
  env.ai = true;
  env.search = '';
  env.params = {};
  env.data = {};
  env.calls.mockReset();
  env.push.mockReset();
});

describe('WeldStash screens', () => {
  it('Today lists what is ready and leads there', () => {
    env.data.today = {
      shipping: { toPick: 4, toPack: 0, rounds: 1, minutes: 12 },
      buying: null,
      questions: { count: 1, first: difference },
      deliveries: [],
      done: null,
      empty: false,
    };
    renderWithProviders(<TodayPage />);
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(links).toContain('/weldstash/shipping');
    expect(links).toContain('/weldstash/questions');
  });

  it('Questions saves the answer that is pressed', async () => {
    env.data.questions = [difference];
    env.data.answerResult = { id: 'count:1', how: 'write_off', doneId: 'done_1' };
    renderWithProviders(<QuestionsPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: /12/ }));
    expect(env.calls).toHaveBeenCalledWith('answer', { id: 'count:1', input: { how: 'write_off' } });
    expect(screen.getByRole('button', { name: /Undo/ })).toBeInTheDocument();
  });

  it('Done for you takes a thing back', async () => {
    env.data.done = {
      items: [{ id: 'done_1', what: 'oldest_first', why: 'expiry_rule', params: { count: 2 }, entityType: null, entityId: null, at: new Date().toISOString(), canUndo: true, undone: false }],
      sinceYesterday: 1,
    };
    renderWithProviders(<DonePage />);
    await userEvent.setup().click(screen.getByRole('button', { name: /Undo/ }));
    expect(env.calls).toHaveBeenCalledWith('undo', 'done_1');
  });

  it('says so when a person may not see the screen', () => {
    env.denied = new Set(['inventory:read']);
    env.data.done = { items: [], sinceYesterday: 0 };
    renderWithProviders(<DonePage />);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('Buying makes the draft orders with the quantities on screen', async () => {
    env.data.buying = {
      suppliers: [
        {
          supplierId: 'sup_1',
          name: 'Atelier Noord',
          currency: 'EUR',
          promisedDays: 5,
          actualDays: 7,
          minimumOrderValue: null,
          lines: [{ planId: 'plan_1', item, onHand: 3, perDay: 2, runsOutOn: '2027-01-05', quantity: 96, minOrderQty: null, orderMultiple: null, unitCost: 2, enoughForDays: 48, arrivesOn: '2027-01-04', gapDays: -1 }],
        },
      ],
      withoutSupplier: [],
      choice: null,
      canWait: { count: 0, soonest: [] },
      plannedAt: '2026-12-30T04:00:00Z',
      enabled: true,
    };
    renderWithProviders(<BuyingPage />);
    const user = userEvent.setup();
    const quantity = screen.getByRole('spinbutton', { name: /Slate mug/ });
    await user.clear(quantity);
    await user.type(quantity, '120');
    await user.click(screen.getByRole('button', { name: /Yes, make the order/ }));
    expect(env.calls).toHaveBeenCalledWith('order', { planIds: ['plan_1'], quantities: { plan_1: 120 } });
    expect(screen.getByRole('link', { name: 'Open PO-7' })).toHaveAttribute('href', '/weldstash/purchase-orders/po_1');
  });

  it('Stock lists what needs a person first', () => {
    env.data.stock = {
      pages: [{ data: [{ item, locationCodes: ['A-02-1'], free: 0, daysLeft: 0, state: 'order_now', quantity: 48, date: null }], pagination: { totalCount: 1, hasMore: false, cursor: null } }],
    };
    renderWithProviders(<StockPage />);
    expect(screen.getByRole('button', { name: 'Slate mug' })).toBeInTheDocument();
  });

  it('Shipping starts a round and opens it', async () => {
    env.data.rounds = {
      warehouse: { id: 'wh_1', name: 'Main' },
      rounds: [{ id: 'proposed:1', number: 1, status: 'proposed', kind: 'small', orders: [{ orderId: 'ord_1', orderNumber: 'WC-1', customerName: 'Lena', city: 'Köln', items: [{ name: 'Slate mug', quantity: 2 }], carrier: null, boxName: 'S' }], stops: 1, minutes: 3, assignedToName: null }],
      leftOut: [],
      toPack: 0,
      sentToday: 0,
    };
    env.data.startResult = { id: 'round_1' };
    renderWithProviders(<ShippingPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: /Start this round/ }));
    expect(env.calls).toHaveBeenCalledWith('start', { orderIds: ['ord_1'], warehouseId: 'wh_1' });
    expect(env.push).toHaveBeenCalledWith('/weldstash/rounds/round_1');
  });

  it('a round takes a stop by scanning the product', async () => {
    env.params = { roundId: 'round_1' };
    env.data.walk = {
      id: 'round_1',
      number: 1,
      boxes: [{ number: 1, pickListId: 'pl_1', orderId: 'ord_1', orderNumber: 'WC-1', customerName: 'Lena' }],
      stops: [{ id: 'li_1', locationCode: 'A-02-1', item: { ...item, barcode: '871' }, lotNumber: null, expiresOn: null, quantity: 2, done: false, lines: [{ box: 1, pickListId: 'pl_1', itemId: 'li_1', quantity: 2, picked: 0, short: 0, done: false }] }],
    };
    renderWithProviders(<RoundPage />);
    await userEvent.setup().type(screen.getByRole('textbox'), '871{Enter}');
    expect(env.calls).toHaveBeenCalledWith('pick', { id: 'pl_1', itemId: 'li_1', input: { quantity: 2, productBarcode: '871', locationBarcode: 'A-02-1' } });
  });

  it('Packing closes a box only when everything is scanned into it', async () => {
    env.data.queue = [{ pickListId: 'pl_1', orderId: 'ord_1', orderNumber: 'WC-1', customerName: 'Lena', boxNumber: 1, roundNumber: 1, items: 1 }];
    env.data.advice = { pickListId: 'pl_1', orderNumber: 'WC-1', customerName: 'Lena', address: null, items: [{ itemId: 'li_1', item: { ...item, barcode: '871' }, quantity: 1, fragile: false }], box: null, boxReason: 'no_boxes', otherBoxes: [], weight: null, weightUnit: 'kg' };
    renderWithProviders(<PackingStation />);
    const user = userEvent.setup();
    const close = screen.getByRole('button', { name: 'Close the box' });
    expect(close).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'mug-1{Enter}');
    await user.click(close);
    expect(env.calls).toHaveBeenCalledWith('pack', 'pl_1');
  });

  it('Receiving by hand receives what is left on the order', async () => {
    env.search = 'order=po_1';
    env.ai = false;
    env.data.lines = [{ id: 'pol_1', productId: 'prod_1', name: 'Slate mug', sku: 'MUG-1', quantityOrdered: 10, quantityReceived: 4 }];
    renderWithProviders(<ReceivePage />);
    const user = userEvent.setup();
    const quantity = screen.getByRole('spinbutton', { name: /Slate mug/ });
    expect(quantity).toHaveValue(6);
    const left = 6;
    await user.click(screen.getByRole('button', { name: /Receive \d+ piece/ }));
    expect(env.calls).toHaveBeenCalledWith('receive', expect.objectContaining({ id: 'po_1', data: expect.objectContaining({ lines: [{ itemId: 'pol_1', quantity: left }] }) }));
    expect(screen.queryByRole('button', { name: /Take a photo/ })).not.toBeInTheDocument();
  });

  it('Counting sends what was typed, never showing what the books expect', async () => {
    env.search = 'count=cnt_1';
    env.data.count = { id: 'cnt_1', countNumber: 'CC-1', warehouseName: 'Main', lines: [{ id: 'line_1', locationCode: 'A-02-1', item: { ...item, barcode: null }, lotNumber: null, counted: null }] };
    env.data.countLineResult = { id: 'line_1', counted: 23, outcome: 'question' };
    renderWithProviders(<CountsPage />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '2' }));
    await user.click(screen.getByRole('button', { name: '3' }));
    await user.click(screen.getByRole('button', { name: 'That is the count' }));
    expect(env.calls).toHaveBeenCalledWith('countLine', { id: 'cnt_1', lineId: 'line_1', input: { counted: 23 } });
    expect(screen.getByRole('link', { name: 'See the questions' })).toBeInTheDocument();
  });

  it('the Warehouse draws the bins and records a move', async () => {
    env.data.map = {
      warehouse: { id: 'wh_1', name: 'Main' },
      warehouses: [],
      bins: [{ id: 'bin_1', code: 'A-02-1', aisle: 'A', rack: '02', shelf: '1', bin: null, sequence: 1, units: 23, items: [item], picks: 8, lastCountedOn: null }],
      binsInUse: 1,
      picksYesterday: 0,
      lastCountedAll: null,
      walk: [],
      moves: [{ id: 'move_1', item, from: { id: 'bin_1', code: 'A-02-1' }, to: { id: 'bin_2', code: 'A-01-1' }, quantity: 23, picks: 8 }],
    };
    renderWithProviders(<WarehousePage />);
    expect(screen.getByRole('button', { name: 'A-02-1: Slate mug' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Yes, I moved them' }));
    expect(env.calls).toHaveBeenCalledWith('move', { id: 'move_1', input: { how: 'moved' } });
  });

  it('Analytics answers a question by name, also without AI', async () => {
    env.ai = false;
    renderWithProviders(<AnalyticsPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Which suppliers are late?' }));
    expect(env.calls).toHaveBeenCalledWith('ask', { analysis: 'late_suppliers', locale: 'en' });
    expect(screen.queryByRole('button', { name: 'ask in words' })).not.toBeInTheDocument();
  });
});
