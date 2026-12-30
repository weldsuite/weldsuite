/**
 * Query hooks of WeldStash's assistant (`/api/stash-assistant/*`): Today, the
 * questions, buying, stock and its look-ahead, picking rounds, packing, the
 * warehouse map, counting, receiving, answers and what it may do.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AskAssistantInput, ReadAnswerInput } from '@weldsuite/app-api-client/schemas/app-assistant';
import type {
  AnswerMoveInput,
  AnswerStashQuestionInput,
  ChooseSupplierInput,
  CountLineInput,
  KeepSupplierInput,
  ListStockQuery,
  MessageDraftInput,
  ReadSlipInput,
  StartCountInput,
  StartRoundInput,
  StashBuying,
  UpdateStashAssistantSettingsInput,
} from '@weldsuite/app-api-client/schemas/stash-assistant';
import { useAppApi } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';

/** Whether the assistant can read words and photos: it needs the install's AI. */
export function isStashAssistantAiAvailable(): boolean {
  return isFeatureAvailable('stash-assistant-ai');
}

export const stashAssistantKeys = {
  all: ['stash-assistant'] as const,
  today: () => [...stashAssistantKeys.all, 'today'] as const,
  questions: () => [...stashAssistantKeys.all, 'questions'] as const,
  done: () => [...stashAssistantKeys.all, 'done'] as const,
  settings: () => [...stashAssistantKeys.all, 'settings'] as const,
  buying: () => [...stashAssistantKeys.all, 'buying'] as const,
  stock: (params: ListStockQuery = {}) => [...stashAssistantKeys.all, 'stock', params] as const,
  stockAhead: (productId: string, variantId: string | null) => [...stashAssistantKeys.all, 'stock-ahead', productId, variantId] as const,
  rounds: (warehouseId: string | null) => [...stashAssistantKeys.all, 'rounds', warehouseId] as const,
  round: (id: string) => [...stashAssistantKeys.all, 'round', id] as const,
  packingQueue: () => [...stashAssistantKeys.all, 'packing'] as const,
  packing: (pickListId: string) => [...stashAssistantKeys.all, 'packing', pickListId] as const,
  warehouse: (id: string | null) => [...stashAssistantKeys.all, 'warehouse', id] as const,
  countIdeas: () => [...stashAssistantKeys.all, 'count-ideas'] as const,
  count: (id: string) => [...stashAssistantKeys.all, 'count', id] as const,
};

/** Everything the assistant shows changes when anything it or a person does changes the stock. */
export function useInvalidateStashAssistant() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: stashAssistantKeys.all });
    void qc.invalidateQueries({ queryKey: ['weldstash'] });
  };
}

export function useStashToday(enabled = true) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.today(),
    queryFn: async () => (await api.stashAssistant.today()).data,
    enabled,
    staleTime: 30_000,
  });
}

export function useStashQuestions(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.questions(),
    queryFn: async () => (await api.stashAssistant.questions()).data,
    enabled: options.enabled ?? true,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useAnswerStashQuestion() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AnswerStashQuestionInput }) =>
      (await api.stashAssistant.answer(id, input)).data,
    onSuccess: invalidate,
  });
}

/** What the person's own words mean (AI). Nothing is done until they press the answer. */
export function useReadStashAnswer() {
  const api = useAppApi();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: ReadAnswerInput }) => (await api.stashAssistant.read(id, input)).data,
  });
}

export function useStashMessageDraft() {
  const api = useAppApi();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: MessageDraftInput }) =>
      (await api.stashAssistant.message(id, input)).data,
  });
}

export function useStashDone(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useInfiniteQuery({
    queryKey: stashAssistantKeys.done(),
    queryFn: async ({ pageParam }) => (await api.stashAssistant.done(pageParam ? { before: pageParam } : {})).data,
    initialPageParam: null as string | null,
    // The next page starts before the oldest row shown, named by its id.
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
    enabled: options.enabled ?? true,
    select: (data) => ({
      items: data.pages.flatMap((page) => page.items),
      sinceYesterday: data.pages[0]?.sinceYesterday ?? 0,
    }),
  });
}

export function useUndoStashDone() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async (id: string) => (await api.stashAssistant.undo(id)).data,
    onSettled: invalidate,
  });
}

export function useStashAssistantSettings(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.settings(),
    queryFn: async () => (await api.stashAssistant.settings()).data,
    enabled: options.enabled ?? true,
    staleTime: 60_000,
  });
}

export function useUpdateStashAssistantSettings() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: UpdateStashAssistantSettingsInput) => (await api.stashAssistant.updateSettings(patch)).data,
    onSuccess: (data) => {
      qc.setQueryData(stashAssistantKeys.settings(), data);
      // Who a question is for may have changed.
      void qc.invalidateQueries({ queryKey: stashAssistantKeys.questions() });
      void qc.invalidateQueries({ queryKey: stashAssistantKeys.today() });
    },
  });
}

export function useStashBuying(enabled = true) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.buying(),
    queryFn: async () => (await api.stashAssistant.buying()).data,
    enabled,
    staleTime: 30_000,
  });
}

function useBuyingMutation<T>(mutationFn: (input: T) => Promise<StashBuying>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      qc.setQueryData(stashAssistantKeys.buying(), data);
      void qc.invalidateQueries({ queryKey: stashAssistantKeys.today() });
    },
  });
}

export function useChooseSupplier() {
  const api = useAppApi();
  return useBuyingMutation<ChooseSupplierInput>(async (input) => (await api.stashAssistant.chooseSupplier(input)).data);
}

export function useKeepSupplier() {
  const api = useAppApi();
  return useBuyingMutation<KeepSupplierInput>(async (input) => (await api.stashAssistant.keepSupplier(input)).data);
}

export function useInfiniteStashStock(params: Omit<ListStockQuery, 'cursor'>) {
  const api = useAppApi();
  return useInfiniteQuery({
    queryKey: stashAssistantKeys.stock(params),
    queryFn: ({ pageParam }) => api.stashAssistant.stock({ ...params, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    placeholderData: keepPreviousData,
  });
}

export function useStockAhead(productId: string | null, variantId: string | null) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.stockAhead(productId ?? '', variantId),
    queryFn: async () => (await api.stashAssistant.stockAhead(productId!, variantId)).data,
    enabled: !!productId,
  });
}

export function useStashRounds(warehouseId?: string, enabled = true) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.rounds(warehouseId ?? null),
    queryFn: async () => (await api.stashAssistant.rounds(warehouseId)).data,
    enabled,
    staleTime: 30_000,
  });
}

export function useStartRound() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async (input: StartRoundInput) => (await api.stashAssistant.startRound(input)).data,
    onSuccess: invalidate,
  });
}

export function useStashRound(id: string) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.round(id),
    queryFn: async () => (await api.stashAssistant.round(id)).data,
  });
}

export function useCancelRound() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async (id: string) => (await api.stashAssistant.cancelRound(id)).data,
    onSuccess: invalidate,
  });
}

export function useFinishRound() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async (id: string) => (await api.stashAssistant.finishRound(id)).data,
    onSuccess: invalidate,
  });
}

export function usePackingQueue() {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.packingQueue(),
    queryFn: async () => (await api.stashAssistant.packingQueue()).data,
  });
}

export function usePackingAdvice(pickListId: string | null) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.packing(pickListId ?? ''),
    queryFn: async () => (await api.stashAssistant.packing(pickListId!)).data,
    enabled: !!pickListId,
  });
}

export function useWarehouseMap(warehouseId?: string) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.warehouse(warehouseId ?? null),
    queryFn: async () => (await api.stashAssistant.warehouse(warehouseId)).data,
    placeholderData: keepPreviousData,
  });
}

export function useAnswerMove() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AnswerMoveInput }) => (await api.stashAssistant.answerMove(id, input)).data,
    onSuccess: invalidate,
  });
}

export function useCountIdeas() {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.countIdeas(),
    queryFn: async () => (await api.stashAssistant.countIdeas()).data,
  });
}

export function useStartCount() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: StartCountInput) => (await api.stashAssistant.startCount(input)).data,
    onSuccess: (data) => {
      qc.setQueryData(stashAssistantKeys.count(data.id), data);
      void qc.invalidateQueries({ queryKey: stashAssistantKeys.countIdeas() });
    },
  });
}

export function useCountRound(id: string | null) {
  const api = useAppApi();
  return useQuery({
    queryKey: stashAssistantKeys.count(id ?? ''),
    queryFn: async () => (await api.stashAssistant.count(id!)).data,
    enabled: !!id,
  });
}

export function useCountLine() {
  const api = useAppApi();
  const invalidate = useInvalidateStashAssistant();
  return useMutation({
    mutationFn: async ({ id, lineId, input }: { id: string; lineId: string; input: CountLineInput }) =>
      (await api.stashAssistant.countLine(id, lineId, input)).data,
    onSuccess: invalidate,
  });
}

export function useReadSlip() {
  const api = useAppApi();
  return useMutation({
    mutationFn: async (input: ReadSlipInput) => (await api.stashAssistant.readSlip(input)).data,
  });
}

export function useAskStash() {
  const api = useAppApi();
  return useMutation({
    mutationFn: async (input: AskAssistantInput) => (await api.stashAssistant.ask(input)).data,
  });
}
