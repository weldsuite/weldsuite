/**
 * Query hooks of WeldCommerce's assistant (`/api/commerce-assistant/*`, Rust
 * only): Today, what happens now with each order, the questions answered one
 * at a time, orders from an email, products from a list, what would help a
 * product, offers, changes to the store in words, answers about the shop, and
 * what was done without asking.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AskAssistantInput } from '@weldsuite/app-api-client/schemas/app-assistant';
import type {
  AnswerNewProductInput,
  AnswerOrderQuestionInput,
  ChangeOrderIdeaInput,
  ListOrdersNowQuery,
  ListProductsHelpQuery,
  OrderIdeaInput,
  ProductIdeaInput,
  RewriteProductInput,
  StartOfferInput,
  StoreIdeaInput,
  UpdateCommerceAssistantSettingsInput,
  WriteTextInput,
} from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useAppApi } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import { commerceKeys } from './use-commerce-queries';

/** Whether words, documents and photos can be read: the install needs a model. Everything else works without. */
export function isCommerceAiAvailable(): boolean {
  return isFeatureAvailable('commerce-assistant-ai');
}

export const commerceAssistantKeys = {
  all: () => [...commerceKeys.all, 'assistant'] as const,
  today: () => [...commerceAssistantKeys.all(), 'today'] as const,
  settings: () => [...commerceAssistantKeys.all(), 'settings'] as const,
  orders: (params: ListOrdersNowQuery) => [...commerceAssistantKeys.all(), 'orders', params] as const,
  orderCounts: () => [...commerceAssistantKeys.all(), 'order-counts'] as const,
  questions: () => [...commerceAssistantKeys.all(), 'questions'] as const,
  done: () => [...commerceAssistantKeys.all(), 'done'] as const,
  batches: () => [...commerceAssistantKeys.all(), 'batches'] as const,
  batch: (id: string) => [...commerceAssistantKeys.batches(), id] as const,
  products: (params: ListProductsHelpQuery) => [...commerceAssistantKeys.all(), 'products', params] as const,
  productSummary: () => [...commerceAssistantKeys.all(), 'product-summary'] as const,
  offers: () => [...commerceAssistantKeys.all(), 'offers'] as const,
  offer: (id: string) => [...commerceAssistantKeys.offers(), id] as const,
  answer: (input: AskAssistantInput) => [...commerceAssistantKeys.all(), 'answer', input] as const,
};

/** Whatever the assistant changed shows up in the module's other screens too. */
function refresh(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: commerceKeys.all });
}

export function useCommerceToday() {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.today(),
    queryFn: async () => (await commerceAssistant.today()).data,
    staleTime: 30_000,
  });
}

export function useCommerceAssistantSettings(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.settings(),
    queryFn: async () => (await commerceAssistant.settings()).data,
    enabled,
    staleTime: 60_000,
  });
}

export function useUpdateCommerceAssistantSettings() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateCommerceAssistantSettingsInput) => commerceAssistant.updateSettings(patch),
    onSuccess: (res) => {
      qc.setQueryData(commerceAssistantKeys.settings(), res.data);
      // Who a question is for may have changed.
      void qc.invalidateQueries({ queryKey: commerceAssistantKeys.questions() });
      void qc.invalidateQueries({ queryKey: commerceAssistantKeys.today() });
    },
  });
}

export function useOrdersNow(params: ListOrdersNowQuery, enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useInfiniteQuery({
    queryKey: commerceAssistantKeys.orders(params),
    queryFn: ({ pageParam }) => commerceAssistant.orders({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pagination?.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    enabled,
  });
}

export function useOrderNowCounts(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.orderCounts(),
    queryFn: async () => (await commerceAssistant.orderCounts()).data,
    enabled,
    staleTime: 60_000,
  });
}

export function useOrderQuestions(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.questions(),
    queryFn: async () => (await commerceAssistant.questions()).data,
    enabled,
    staleTime: 30_000,
  });
}

export function useAnswerOrderQuestion() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AnswerOrderQuestionInput }) => commerceAssistant.answer(id, input).then((res) => res.data),
    onSuccess: () => refresh(qc),
  });
}

/** What someone's own words mean. Nothing is done with it until they press the answer. */
export function useReadOrderAnswer() {
  const { commerceAssistant } = useAppApi();
  return useMutation({
    mutationFn: ({ id, text, locale }: { id: string; text: string; locale?: string }) =>
      commerceAssistant.read(id, { text, locale }).then((res) => res.data),
  });
}

/** A message to the customer about the order, to send from the person's own mail. */
export function useCustomerMessage() {
  const { commerceAssistant } = useAppApi();
  return useMutation({
    mutationFn: ({ id, locale }: { id: string; locale?: string }) => commerceAssistant.message(id, { locale }).then((res) => res.data),
  });
}

export function useCommerceDone(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useInfiniteQuery({
    queryKey: commerceAssistantKeys.done(),
    queryFn: async ({ pageParam }) => (await commerceAssistant.done({ before: pageParam })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
    enabled,
  });
}

export function useUndoCommerceDone() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commerceAssistant.undo(id).then((res) => res.data),
    // Also when it failed: somebody else may have taken it back already.
    onSettled: () => refresh(qc),
  });
}

export function useOrderIdea() {
  const { commerceAssistant } = useAppApi();
  return useMutation({ mutationFn: (input: OrderIdeaInput) => commerceAssistant.orderIdea(input).then((res) => res.data) });
}

export function useChangeOrderIdea() {
  const { commerceAssistant } = useAppApi();
  return useMutation({ mutationFn: (input: ChangeOrderIdeaInput) => commerceAssistant.changeOrderIdea(input).then((res) => res.data) });
}

export function useCreateNewProducts() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProductIdeaInput) => commerceAssistant.newProducts(input).then((res) => res.data),
    onSuccess: (batch) => {
      qc.setQueryData(commerceAssistantKeys.batch(batch.id), batch);
      refresh(qc);
    },
  });
}

export function useNewProductBatches(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.batches(),
    queryFn: async () => (await commerceAssistant.newProductBatches()).data,
    enabled,
  });
}

export function useNewProductBatch(id: string | undefined) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.batch(id ?? ''),
    queryFn: async () => (await commerceAssistant.newProductBatch(id!)).data,
    enabled: !!id,
  });
}

export function useAnswerNewProduct() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ batchId, productId, how }: { batchId: string; productId: string } & AnswerNewProductInput) =>
      commerceAssistant.answerNewProduct(batchId, productId, { how }).then((res) => res.data),
    onSuccess: () => refresh(qc),
  });
}

export function useRewriteProduct() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ batchId, productId, ...input }: { batchId: string; productId: string } & RewriteProductInput) =>
      commerceAssistant.rewriteProduct(batchId, productId, input).then((res) => res.data),
    onSuccess: () => refresh(qc),
  });
}

export function useProductsHelp(params: ListProductsHelpQuery) {
  const { commerceAssistant } = useAppApi();
  return useInfiniteQuery({
    queryKey: commerceAssistantKeys.products(params),
    queryFn: ({ pageParam }) => commerceAssistant.products({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pagination?.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
  });
}

export function useProductHelpSummary() {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.productSummary(),
    queryFn: async () => (await commerceAssistant.productSummary()).data,
    staleTime: 60_000,
  });
}

export function useWriteProductText() {
  const { commerceAssistant } = useAppApi();
  return useMutation({ mutationFn: (input: WriteTextInput) => commerceAssistant.writeText(input).then((res) => res.data) });
}

export function useOfferIdeas(enabled = true) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.offers(),
    queryFn: async () => (await commerceAssistant.offers()).data,
    enabled,
    staleTime: 60_000,
  });
}

export function useOfferIdea(id: string | null) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.offer(id ?? ''),
    queryFn: async () => (await commerceAssistant.offer(id!)).data,
    enabled: !!id,
  });
}

export function useStartOffer() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: StartOfferInput }) => commerceAssistant.startOffer(id, input).then((res) => res.data),
    onSuccess: () => refresh(qc),
  });
}

export function useDismissOffer() {
  const { commerceAssistant } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commerceAssistant.dismissOffer(id).then((res) => res.data),
    onSuccess: () => refresh(qc),
  });
}

export function useStoreIdea() {
  const { commerceAssistant } = useAppApi();
  return useMutation({
    mutationFn: ({ siteId, input }: { siteId: string; input: StoreIdeaInput }) => commerceAssistant.storeIdea(siteId, input).then((res) => res.data),
  });
}

/** An answer about the shop. The same question is asked once, so it does not cost a second model call on return. */
export function useCommerceAnswer(input: AskAssistantInput | null) {
  const { commerceAssistant } = useAppApi();
  return useQuery({
    queryKey: commerceAssistantKeys.answer(input ?? {}),
    queryFn: async () => (await commerceAssistant.ask(input!)).data,
    enabled: input !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
