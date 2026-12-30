/**
 * Query hooks of WeldKnow's assistant (`/api/knowledge/assistant/*`): Today,
 * the questions, asking and telling, what it did and may do.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AnswerKnowQuestionInput,
  AskColleagueInput,
  AskKnowInput,
  ReadInInput,
  TellKnowInput,
  UpdateKnowAssistantSettingsInput,
} from '@weldsuite/app-api-client/schemas/know-assistant';
import { useAppApi } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import { knowledgeKeys } from './use-knowledge-queries';

/** Whether the assistant can answer in words, be told things and write pages: it needs the install's AI. */
export function isKnowAssistantAiAvailable(): boolean {
  return isFeatureAvailable('know-assistant-ai');
}

/** Under `knowledgeKeys.all`: read again whenever anything is changed here. */
export const knowAssistantKeys = {
  all: [...knowledgeKeys.all, 'assistant'] as const,
  today: () => [...knowAssistantKeys.all, 'today'] as const,
  questions: () => [...knowAssistantKeys.all, 'questions'] as const,
  question: (id: string) => [...knowAssistantKeys.all, 'question', id] as const,
  done: () => [...knowAssistantKeys.all, 'done'] as const,
  settings: () => [...knowAssistantKeys.all, 'settings'] as const,
};

/** Outside `knowledgeKeys`: an answer costs a model call, so no change to a page asks it again. */
export const knowAnswerKeys = {
  ask: (question: string) => ['know-answer', 'ask', question] as const,
  search: (words: string) => ['know-answer', 'search', words] as const,
};

/** A page may have changed: everything about pages is read again. */
function useInvalidateKnow() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: knowledgeKeys.all });
}

export function useKnowToday(enabled = true) {
  const api = useAppApi();
  return useQuery({
    queryKey: knowAssistantKeys.today(),
    queryFn: async () => (await api.knowAssistant.today()).data,
    enabled,
    staleTime: 30_000,
  });
}

/** Looks for what is new since the last time; the server decides whether it is time. */
export function useKnowLook() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async (locale: string) => (await api.knowAssistant.look(locale)).data,
    onSettled: invalidate,
  });
}

export function useKnowReadIn() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async (input: ReadInInput) => (await api.knowAssistant.readIn(input)).data,
    onSuccess: invalidate,
  });
}

export function useKnowQuestions(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useQuery({
    queryKey: knowAssistantKeys.questions(),
    queryFn: async () => (await api.knowAssistant.questions()).data,
    enabled: options.enabled ?? true,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useKnowQuestion(id: string | null) {
  const api = useAppApi();
  return useQuery({
    queryKey: knowAssistantKeys.question(id ?? ''),
    queryFn: async () => (await api.knowAssistant.question(id!)).data,
    enabled: !!id,
    retry: false,
  });
}

export function useAnswerKnowQuestion() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AnswerKnowQuestionInput }) =>
      (await api.knowAssistant.answer(id, input)).data,
    onSuccess: invalidate,
  });
}

export function useAskKnowColleague() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async (input: AskColleagueInput) => (await api.knowAssistant.askColleague(input)).data,
    onSuccess: invalidate,
  });
}

export function useTellKnow() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async (input: TellKnowInput) => (await api.knowAssistant.tell(input)).data,
    onSuccess: invalidate,
  });
}

/** The answer to a question, kept while the tab is open: coming back to it does not ask again. */
export function useKnowAnswer(input: AskKnowInput | null) {
  const api = useAppApi();
  return useQuery({
    queryKey: knowAnswerKeys.ask(input?.question ?? ''),
    queryFn: async () => (await api.knowAssistant.ask(input!)).data,
    enabled: !!input,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** The pages about something, by words and by meaning. */
export function useKnowSearch(words: string) {
  const api = useAppApi();
  const wanted = words.trim();
  return useQuery({
    queryKey: knowAnswerKeys.search(wanted),
    queryFn: async () => (await api.knowAssistant.search(wanted)).data,
    enabled: wanted.length > 1,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useKnowDone(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useInfiniteQuery({
    queryKey: knowAssistantKeys.done(),
    queryFn: async ({ pageParam }) => (await api.knowAssistant.done(pageParam ? { before: pageParam } : {})).data,
    initialPageParam: null as string | null,
    // The next page starts before the oldest row shown, named by its id.
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
    enabled: options.enabled ?? true,
    select: (data) => ({
      items: data.pages.flatMap((page) => page.items),
      answers: data.pages[0]?.answers ?? { answered: 0, unanswered: 0, pages: 0 },
    }),
  });
}

/** Takes back one or more things that were done, newest first. */
export function useUndoKnowDone() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async (ids: readonly string[]) => {
      for (const id of [...ids].reverse()) await api.knowAssistant.undo(id);
    },
    onSettled: invalidate,
  });
}

export function useCheckKnowPage() {
  const api = useAppApi();
  const invalidate = useInvalidateKnow();
  return useMutation({
    mutationFn: async ({ pageId, right }: { pageId: string; right: boolean }) => {
      if (right) await api.knowAssistant.check(pageId);
      else await api.knowAssistant.uncheck(pageId);
    },
    onSuccess: invalidate,
  });
}

export function useKnowAssistantSettings(options: { enabled?: boolean } = {}) {
  const api = useAppApi();
  return useQuery({
    queryKey: knowAssistantKeys.settings(),
    queryFn: async () => (await api.knowAssistant.settings()).data,
    enabled: options.enabled ?? true,
    staleTime: 60_000,
  });
}

export function useUpdateKnowAssistantSettings() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: UpdateKnowAssistantSettingsInput) => (await api.knowAssistant.updateSettings(patch)).data,
    onSuccess: (data) => qc.setQueryData(knowAssistantKeys.settings(), data),
  });
}
