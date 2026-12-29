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
} from '@/lib/api/domains/weldbooks-assistant';
import { processingApi } from '@/lib/api/domains/weldbooks-processing';
import { isFeatureAvailable } from '@/lib/edition';
import { accountingKeys } from './use-accounting-queries';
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
  idea: (lineId: string) => [...accountingKeys.all, 'assistant-idea', lineId] as const,
  done: (direction: DoneDirection) => [...accountingKeys.bankTransactions.all, 'assistant-done', direction] as const,
  settings: () => [...accountingKeys.settings(), 'assistant'] as const,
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

/** What the AI thinks a payment nobody knows is. The server keeps the idea, so a line is only thought about once. */
export function useAssistantIdea(lineId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistantKeys.idea(lineId ?? ''),
    queryFn: async () => (await assistantApi.think(lineId!)).data,
    enabled: !!lineId && (options.enabled ?? true) && isBooksAssistantAiAvailable(),
    staleTime: Infinity,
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
