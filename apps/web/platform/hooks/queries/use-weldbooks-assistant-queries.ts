/**
 * Query hooks of WeldBooks' assistant (Today, the questions about bank lines,
 * Done for you, What I may do). Served by the Rust backend only: gate the
 * screens on `isBooksAssistantAvailable()`.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountingApi } from '@/lib/api/domains/weldbooks';
import {
  assistantApi,
  type AnswerInput,
  type AssistantSettingsPatch,
  type DoneDirection,
  type InvoiceSentence,
} from '@/lib/api/domains/weldbooks-assistant';
import { processingApi } from '@/lib/api/domains/weldbooks-processing';
import { isFeatureAvailable } from '@/lib/edition';
import { getLocale } from '@/lib/i18n';
import { accountingKeys } from './use-accounting-queries';
import { timeBillingKeys } from './use-weldbooks-time-billing-queries';
import { invalidateAfterProcessing } from './use-weldbooks-processing-queries';

/** Whether this deployment has the WeldBooks assistant (the Rust backend only). */
export function isBooksAssistantAvailable(): boolean {
  return isFeatureAvailable('books-assistant');
}

/** Whether the assistant can read words and unknown payments: it needs the install's AI. */
export function isBooksAssistantAiAvailable(): boolean {
  return isBooksAssistantAvailable() && isFeatureAvailable('books-assistant-ai');
}

// The questions and the done list sit under the bank lines' key, so everything
// that books, undoes or imports a line refreshes them.
export const assistantKeys = {
  questions: (mine: boolean) => [...accountingKeys.bankTransactions.all, 'assistant-questions', mine] as const,
  // The AI explains itself in the language of the screen.
  idea: (lineId: string, locale: string) => [...accountingKeys.all, 'assistant-idea', lineId, locale] as const,
  done: (direction: DoneDirection) => [...accountingKeys.bankTransactions.all, 'assistant-done', direction] as const,
  question: (lineId: string) => [...accountingKeys.bankTransactions.all, 'assistant-question', lineId] as const,
  toReview: () => [...accountingKeys.bankTransactions.all, 'assistant-review'] as const,
  settings: () => [...accountingKeys.settings(), 'assistant'] as const,
  // Under the reports: what books, pays or invoices refreshes those.
  forecast: (days: number) => [...accountingKeys.all, 'reports', 'forecast', days] as const,
};

/** The open questions: the caller's own, or everyone's. */
export function useAssistantQuestions(mine: boolean, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.questions(mine),
    queryFn: async () => (await assistantApi.questions(mine)).data,
    enabled: (options.enabled ?? true) && isBooksAssistantAvailable(),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/** The question about one bank line, or null once it is booked. */
export function useAssistantQuestion(lineId: string | null) {
  return useQuery({
    queryKey: assistantKeys.question(lineId ?? ''),
    queryFn: async () => (await assistantApi.question(lineId!)).data.questions[0] ?? null,
    enabled: !!lineId && isBooksAssistantAvailable(),
    staleTime: 30_000,
  });
}

/** What colleagues answered, for the accountant to agree with. */
export function useAnswersToReview(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.toReview(),
    queryFn: async () => (await assistantApi.toReview()).data,
    enabled: (options.enabled ?? true) && isBooksAssistantAvailable(),
    staleTime: 30_000,
  });
}

/** What the AI thinks a payment nobody knows is. The server keeps the idea, so a line is only thought about once. */
export function useAssistantIdea(lineId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.idea(lineId ?? '', getLocale()),
    queryFn: async () => (await assistantApi.think(lineId!)).data,
    enabled: !!lineId && (options.enabled ?? true) && isBooksAssistantAiAvailable(),
    staleTime: Infinity,
    // Never refetched, so an idea kept in the browser would outlive the one the server replaced it with.
    meta: { persist: false },
    retry: false,
  });
}

/** The person's own words about a line, as an answer to confirm. Nothing is booked. */
export function useThinkAboutLine() {
  return useMutation({
    mutationFn: ({ lineId, text }: { lineId: string; text: string }) =>
      assistantApi.think(lineId, text).then((res) => res.data),
  });
}

export function useAnswerQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ lineId, input }: { lineId: string; input: AnswerInput }) =>
      assistantApi.answer(lineId, input).then((res) => res.data),
    onSuccess: (result) => {
      invalidateAfterProcessing(qc);
      if (result.rule) void qc.invalidateQueries({ queryKey: accountingKeys.reconciliationRules.all });
    },
  });
}

/** Take an answer back: every line it booked becomes a question again, and the rule it made goes. */
export function useUndoAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lineIds, ruleId }: { lineIds: readonly string[]; ruleId?: string | null }) => {
      // The rule first: a line that comes back must not be booked by it again.
      if (ruleId) await accountingApi.deleteReconciliationRule(ruleId);
      for (const lineId of lineIds) await processingApi.undo(lineId);
    },
    // Also after a failure half way: some lines may be back.
    onSettled: () => {
      invalidateAfterProcessing(qc);
      void qc.invalidateQueries({ queryKey: accountingKeys.reconciliationRules.all });
    },
  });
}

/** What was booked without asking, newest first. */
export function useDoneForYou(direction: DoneDirection, options: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: assistantKeys.done(direction),
    queryFn: async ({ pageParam }) => (await assistantApi.done(direction, pageParam)).data,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: (options.enabled ?? true) && isBooksAssistantAvailable(),
    select: (data) => ({
      items: data.pages.flatMap((page) => page.items),
      total: data.pages[0]?.total ?? 0,
    }),
  });
}

export function useAssistantSettings(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.settings(),
    queryFn: async () => (await assistantApi.settings()).data,
    enabled: (options.enabled ?? true) && isBooksAssistantAvailable(),
    staleTime: 60_000,
  });
}

export function useUpdateAssistantSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: AssistantSettingsPatch) => assistantApi.updateSettings(patch),
    onSuccess: (res) => {
      qc.setQueryData(assistantKeys.settings(), res.data);
      // Who a question is for may have changed.
      void qc.invalidateQueries({ queryKey: [...accountingKeys.bankTransactions.all, 'assistant-questions'] });
    },
  });
}

/** The bank balance of the coming days: what the books know is going to happen to it. */
export function useForecast(days: number, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.forecast(days),
    queryFn: async () => (await assistantApi.forecast(days)).data,
    enabled: (options.enabled ?? true) && isBooksAssistantAvailable(),
    staleTime: 60_000,
  });
}

/** What the person wants to try, as a change to draw. Nothing in the books changes. */
export function useWhatIf() {
  return useMutation({
    mutationFn: (text: string) => assistantApi.whatIf(text).then((res) => res.data),
  });
}

/** An invoice from one sentence, or a draft changed by one. Nothing is sent. */
export function useInvoiceFromSentence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InvoiceSentence) => assistantApi.invoiceFromSentence(input).then((res) => res.data),
    onSuccess: (idea) => {
      if (!('invoiceId' in idea)) return;
      void qc.invalidateQueries({ queryKey: accountingKeys.invoices.all });
      // The hours on it are not up for invoicing any more.
      void qc.invalidateQueries({ queryKey: timeBillingKeys.all });
    },
  });
}
