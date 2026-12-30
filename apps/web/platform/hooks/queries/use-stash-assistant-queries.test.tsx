import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  today: vi.fn(),
  questions: vi.fn(),
  answer: vi.fn(),
  read: vi.fn(),
  message: vi.fn(),
  done: vi.fn(),
  undo: vi.fn(),
  settings: vi.fn(),
  updateSettings: vi.fn(),
  buying: vi.fn(),
  chooseSupplier: vi.fn(),
  keepSupplier: vi.fn(),
  stock: vi.fn(),
  stockAhead: vi.fn(),
  rounds: vi.fn(),
  startRound: vi.fn(),
  round: vi.fn(),
  cancelRound: vi.fn(),
  finishRound: vi.fn(),
  packingQueue: vi.fn(),
  packing: vi.fn(),
  warehouse: vi.fn(),
  answerMove: vi.fn(),
  countIdeas: vi.fn(),
  startCount: vi.fn(),
  count: vi.fn(),
  countLine: vi.fn(),
  readSlip: vi.fn(),
  ask: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: api }) }));

import { setRuntimeConfig } from '@/lib/runtime-config';
import {
  isStashAssistantAiAvailable,
  stashAssistantKeys,
  useAnswerMove,
  useAnswerStashQuestion,
  useAskStash,
  useCancelRound,
  useChooseSupplier,
  useCountIdeas,
  useCountLine,
  useCountRound,
  useFinishRound,
  useInfiniteStashStock,
  useKeepSupplier,
  usePackingAdvice,
  usePackingQueue,
  useReadSlip,
  useReadStashAnswer,
  useStartCount,
  useStartRound,
  useStashAssistantSettings,
  useStashBuying,
  useStashDone,
  useStashMessageDraft,
  useStashQuestions,
  useStashRound,
  useStashRounds,
  useStashToday,
  useStockAhead,
  useUndoStashDone,
  useUpdateStashAssistantSettings,
  useWarehouseMap,
} from './use-stash-assistant-queries';
import { weldstashKeys } from './use-weldstash-queries';

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** What the screens hold; a mutation marks the ones it changed as stale. */
const HELD: Record<string, QueryKey> = {
  today: stashAssistantKeys.today(),
  questions: stashAssistantKeys.questions(),
  done: stashAssistantKeys.done(),
  settings: stashAssistantKeys.settings(),
  buying: stashAssistantKeys.buying(),
  stock: stashAssistantKeys.stock({ view: 'needs' }),
  rounds: stashAssistantKeys.rounds('wh_1'),
  round: stashAssistantKeys.round('rnd_1'),
  packing: stashAssistantKeys.packing('pl_1'),
  warehouse: stashAssistantKeys.warehouse(null),
  countIdeas: stashAssistantKeys.countIdeas(),
  count: stashAssistantKeys.count('cnt_1'),
  weldstash: [...weldstashKeys.all, 'inventory'],
  otherApp: ['weldcommerce', 'orders'],
};
const EVERYTHING_OF_STASH = Object.keys(HELD).filter((name) => name !== 'otherApp');

function holdEverything() {
  for (const key of Object.values(HELD)) client.setQueryData(key, 'held');
}
const stale = () => Object.keys(HELD).filter((name) => client.getQueryState(HELD[name]!)?.isInvalidated);

/** What a table of hooks with different answers has in common. */
interface Read {
  isSuccess: boolean;
  fetchStatus: string;
  data: unknown;
}

async function mutate<V, D>(useHook: () => { mutateAsync: (variables: V) => Promise<D> }, variables: V): Promise<D> {
  const { result } = renderHook(useHook, { wrapper });
  return act(() => result.current.mutateAsync(variables));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(() => setRuntimeConfig(null));

describe('isStashAssistantAiAvailable', () => {
  it("follows the install's list of what it lacks", () => {
    expect(isStashAssistantAiAvailable()).toBe(true);
    setRuntimeConfig({ backend: 'rust', edition: 'selfhost', modules: ['core', 'stash'], unavailableFeatures: ['stash-assistant-ai'] });
    expect(isStashAssistantAiAvailable()).toBe(false);
  });
});

describe('reads', () => {
  it.each([
    { name: 'today', use: () => useStashToday(), method: api.today, args: [], key: stashAssistantKeys.today() },
    { name: 'the questions', use: () => useStashQuestions(), method: api.questions, args: [], key: stashAssistantKeys.questions() },
    { name: 'the settings', use: () => useStashAssistantSettings(), method: api.settings, args: [], key: stashAssistantKeys.settings() },
    { name: 'what to buy', use: () => useStashBuying(), method: api.buying, args: [], key: stashAssistantKeys.buying() },
    { name: 'a variant ahead', use: () => useStockAhead('prod_1', 'var_1'), method: api.stockAhead, args: ['prod_1', 'var_1'], key: stashAssistantKeys.stockAhead('prod_1', 'var_1') },
    { name: 'the rounds of every warehouse', use: () => useStashRounds(), method: api.rounds, args: [undefined], key: stashAssistantKeys.rounds(null) },
    { name: 'the rounds of one warehouse', use: () => useStashRounds('wh_1'), method: api.rounds, args: ['wh_1'], key: stashAssistantKeys.rounds('wh_1') },
    { name: 'one round', use: () => useStashRound('rnd_1'), method: api.round, args: ['rnd_1'], key: stashAssistantKeys.round('rnd_1') },
    { name: 'the packing queue', use: () => usePackingQueue(), method: api.packingQueue, args: [], key: stashAssistantKeys.packingQueue() },
    { name: 'how to pack an order', use: () => usePackingAdvice('pl_1'), method: api.packing, args: ['pl_1'], key: stashAssistantKeys.packing('pl_1') },
    { name: 'the first warehouse', use: () => useWarehouseMap(), method: api.warehouse, args: [undefined], key: stashAssistantKeys.warehouse(null) },
    { name: 'one warehouse', use: () => useWarehouseMap('wh_1'), method: api.warehouse, args: ['wh_1'], key: stashAssistantKeys.warehouse('wh_1') },
    { name: 'what to count', use: () => useCountIdeas(), method: api.countIdeas, args: [], key: stashAssistantKeys.countIdeas() },
    { name: 'one count', use: () => useCountRound('cnt_1'), method: api.count, args: ['cnt_1'], key: stashAssistantKeys.count('cnt_1') },
  ])('asks for $name and keeps the answer under its own key', async ({ use, method, args, key }) => {
    const answer = { answer: 'from the server' };
    method.mockResolvedValue({ data: answer });
    const { result } = renderHook<Read, unknown>(use, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(method.mock.calls).toEqual([args]);
    expect(result.current.data).toEqual(answer);
    expect(client.getQueryData(key)).toEqual(answer);
  });

  it.each([
    { name: 'today when it is switched off', use: () => useStashToday(false), method: api.today },
    { name: 'the questions when they are switched off', use: () => useStashQuestions({ enabled: false }), method: api.questions },
    { name: 'the settings when they are switched off', use: () => useStashAssistantSettings({ enabled: false }), method: api.settings },
    { name: 'what was done when it is switched off', use: () => useStashDone({ enabled: false }), method: api.done },
    { name: 'what to buy when it is switched off', use: () => useStashBuying(false), method: api.buying },
    { name: 'the rounds when they are switched off', use: () => useStashRounds('wh_1', false), method: api.rounds },
    { name: 'the look-ahead without a product', use: () => useStockAhead(null, null), method: api.stockAhead },
    { name: 'how to pack without an order', use: () => usePackingAdvice(null), method: api.packing },
    { name: 'a count without one', use: () => useCountRound(null), method: api.count },
  ])('does not ask for $name', ({ use, method }) => {
    const { result } = renderHook<Read, unknown>(use, { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(method).not.toHaveBeenCalled();
  });

  it('keeps the map on screen while another warehouse loads', async () => {
    api.warehouse.mockResolvedValueOnce({ data: { warehouse: { id: 'wh_1' } } }).mockReturnValueOnce(new Promise(() => undefined));
    const { result, rerender } = renderHook(({ id }) => useWarehouseMap(id), { wrapper, initialProps: { id: 'wh_1' } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    rerender({ id: 'wh_2' });
    expect(api.warehouse).toHaveBeenLastCalledWith('wh_2');
    expect(result.current.data).toEqual({ warehouse: { id: 'wh_1' } });
    expect(result.current.isPlaceholderData).toBe(true);
  });
});

describe('useInfiniteStashStock', () => {
  it('sends the filters, and the cursor from the second page on', async () => {
    api.stock
      .mockResolvedValueOnce({ data: [{ free: 1 }], pagination: { totalCount: 2, hasMore: true, cursor: 'c2' } })
      .mockResolvedValueOnce({ data: [{ free: 2 }], pagination: { totalCount: 2, hasMore: false, cursor: 'c3' } });
    const { result } = renderHook(() => useInfiniteStashStock({ view: 'all', search: 'bowl' }), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.stock.mock.calls).toEqual([
      [{ view: 'all', search: 'bowl', cursor: undefined }],
      [{ view: 'all', search: 'bowl', cursor: 'c2' }],
    ]);
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('stops when there should be more but no cursor came', async () => {
    api.stock.mockResolvedValue({ data: [], pagination: { totalCount: 2, hasMore: true, cursor: null } });
    const { result } = renderHook(() => useInfiniteStashStock({}), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe('useStashDone', () => {
  it('goes on before the oldest row shown, and puts the pages in one list', async () => {
    const [first, second, third] = [
      { id: 'done_3', at: '2026-12-03T09:00:00Z' },
      { id: 'done_2', at: '2026-12-02T09:00:00Z' },
      { id: 'done_1', at: '2026-12-01T09:00:00Z' },
    ];
    api.done
      .mockResolvedValueOnce({ data: { items: [first, second], hasMore: true, sinceYesterday: 2 } })
      .mockResolvedValueOnce({ data: { items: [third], hasMore: false, sinceYesterday: 9 } });
    const { result } = renderHook(() => useStashDone(), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.done.mock.calls).toEqual([[{}], [{ before: '2026-12-02T09:00:00Z' }]]);
    await waitFor(() => expect(result.current.data).toEqual({ items: [first, second, third], sinceYesterday: 2 }));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('has no next page after an empty one', async () => {
    api.done.mockResolvedValue({ data: { items: [], hasMore: true, sinceYesterday: 0 } });
    const { result } = renderHook(() => useStashDone(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe('what changes the stock', () => {
  const round = { orderIds: ['ord_1'] };
  it.each([
    {
      name: 'answering a question',
      run: () => mutate(useAnswerStashQuestion, { id: 'q_1', input: { how: 'write_off' } }),
      method: api.answer,
      args: ['q_1', { how: 'write_off' }],
    },
    { name: 'taking something back', run: () => mutate(useUndoStashDone, 'done_1'), method: api.undo, args: ['done_1'] },
    { name: 'starting a round', run: () => mutate(useStartRound, round), method: api.startRound, args: [round] },
    { name: 'cancelling a round', run: () => mutate(useCancelRound, 'rnd_1'), method: api.cancelRound, args: ['rnd_1'] },
    { name: 'finishing a round', run: () => mutate(useFinishRound, 'rnd_1'), method: api.finishRound, args: ['rnd_1'] },
    {
      name: 'answering a move',
      run: () => mutate(useAnswerMove, { id: 'move_1', input: { how: 'moved' } }),
      method: api.answerMove,
      args: ['move_1', { how: 'moved' }],
    },
    {
      name: 'counting a line',
      run: () => mutate(useCountLine, { id: 'cnt_1', lineId: 'line_1', input: { counted: 4 } }),
      method: api.countLine,
      args: ['cnt_1', 'line_1', { counted: 4 }],
    },
  ])('$name refreshes the assistant and the rest of WeldStash, not other apps', async ({ run, method, args }) => {
    holdEverything();
    method.mockResolvedValue({ data: { id: 'answered' } });
    await expect(run()).resolves.toEqual({ id: 'answered' });
    expect(method.mock.calls).toEqual([args]);
    expect(stale()).toEqual(EVERYTHING_OF_STASH);
  });

  it('refreshes nothing when an answer failed', async () => {
    holdEverything();
    api.answer.mockRejectedValue(new Error('no'));
    await expect(mutate(useAnswerStashQuestion, { id: 'q_1', input: { how: 'leave' } })).rejects.toThrow('no');
    expect(stale()).toEqual([]);
  });

  it('refreshes after a failed undo too: it may have been taken back already', async () => {
    holdEverything();
    api.undo.mockRejectedValue(new Error('gone'));
    await expect(mutate(useUndoStashDone, 'done_1')).rejects.toThrow('gone');
    expect(stale()).toEqual(EVERYTHING_OF_STASH);
  });
});

describe('what answers with the new state', () => {
  it('shows the saved settings at once, and asks again whose questions there are', async () => {
    holdEverything();
    const saved = { fallbackDays: 5 };
    api.updateSettings.mockResolvedValue({ data: saved });
    await mutate(useUpdateStashAssistantSettings, { fallbackDays: 5 });
    expect(api.updateSettings.mock.calls).toEqual([[{ fallbackDays: 5 }]]);
    expect(client.getQueryData(stashAssistantKeys.settings())).toEqual(saved);
    expect(stale().sort()).toEqual(['questions', 'today']);
  });

  it.each([
    {
      name: 'choosing another supplier',
      run: () => mutate(useChooseSupplier, { planId: 'plan_1', productSupplierId: 'ps_1' }),
      method: api.chooseSupplier,
      input: { planId: 'plan_1', productSupplierId: 'ps_1' },
    },
    { name: 'keeping the supplier', run: () => mutate(useKeepSupplier, { planId: 'plan_1' }), method: api.keepSupplier, input: { planId: 'plan_1' } },
  ])('$name shows the new buying list at once, and counts Today again', async ({ run, method, input }) => {
    holdEverything();
    const buying = { suppliers: [], choice: null };
    method.mockResolvedValue({ data: buying });
    await run();
    expect(method.mock.calls).toEqual([[input]]);
    expect(client.getQueryData(stashAssistantKeys.buying())).toEqual(buying);
    expect(stale()).toEqual(['today']);
  });

  it('opens a new count without loading it, and refreshes the open counts', async () => {
    holdEverything();
    const count = { id: 'cnt_9', countNumber: 'C-9', lines: [] };
    api.startCount.mockResolvedValue({ data: count });
    await mutate(useStartCount, { locationIds: ['loc_1'] });
    expect(api.startCount.mock.calls).toEqual([[{ locationIds: ['loc_1'] }]]);
    expect(client.getQueryData(stashAssistantKeys.count('cnt_9'))).toEqual(count);
    expect(stale()).toEqual(['countIdeas']);
  });
});

describe('what only reads or writes words', () => {
  const slip = { mime: 'image/png', data: 'AAAA' };
  it.each([
    {
      name: 'reading an answer',
      run: () => mutate(useReadStashAnswer, { id: 'q_1', input: { text: 'they fell' } }),
      method: api.read,
      args: ['q_1', { text: 'they fell' }],
    },
    {
      name: 'drafting a message',
      run: () => mutate(useStashMessageDraft, { id: 'q_1', input: { to: 'carrier' } }),
      method: api.message,
      args: ['q_1', { to: 'carrier' }],
    },
    { name: 'reading a packing slip', run: () => mutate(useReadSlip, slip), method: api.readSlip, args: [slip] },
    { name: 'asking about the stock', run: () => mutate(useAskStash, { analysis: 'ran_out' }), method: api.ask, args: [{ analysis: 'ran_out' }] },
  ])('$name gives the answer and refreshes nothing', async ({ run, method, args }) => {
    holdEverything();
    method.mockResolvedValue({ data: { reply: 'an answer' } });
    await expect(run()).resolves.toEqual({ reply: 'an answer' });
    expect(method.mock.calls).toEqual([args]);
    expect(stale()).toEqual([]);
  });
});
