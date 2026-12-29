import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspaceClientMaybe } from '@weldsuite/realtime/react';
import { topics } from '@weldsuite/realtime/topics';
import type { WorkspaceEvent } from '@weldsuite/realtime/types';
import { readAiMeta } from '@/components/ai/ai-meta-badge';
import { useAppApi } from '@/lib/api/use-app-api';
import { useAuth } from '@/lib/auth';

/** Outside `mailKeys.all`: marking a conversation read must not ask again. */
const draftAnswerKeys = {
  all: ['mail-draft-answers'] as const,
  waiting: () => [...draftAnswerKeys.all, 'waiting'] as const,
  message: (messageId: string) => [...draftAnswerKeys.all, 'message', messageId] as const,
};

/**
 * The answer WeldMail wrote ahead for a message (`GET /api/mail-ai/draft-answers/:id`),
 * null without one. It is written a moment after the mail came in, so the
 * query listens for it.
 */
export function useDraftAnswer(messageId: string, enabled: boolean) {
  const { mailAi } = useAppApi();
  const qc = useQueryClient();
  const { userId } = useAuth();
  const client = useWorkspaceClientMaybe();
  const queryKey = draftAnswerKeys.message(messageId);
  useEffect(() => {
    if (!enabled || !userId || !client) return undefined;
    return client.on(topics.mail(userId), (event: WorkspaceEvent) => {
      if (event.event !== 'mail:draft_answer') return;
      if ((event.data as { messageId?: string }).messageId !== messageId) return;
      void qc.invalidateQueries({ queryKey: draftAnswerKeys.message(messageId) });
    });
  }, [enabled, userId, client, messageId, qc]);
  const answer = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await mailAi.draftAnswer(messageId);
      return { draft: res.data.draft, ai: readAiMeta(res) };
    },
    enabled,
    retry: false,
    // Mail content: not written to disk.
    meta: { persist: false },
  });
  const remove = useMutation({
    mutationFn: () => mailAi.removeDraftAnswer(messageId),
    onSuccess: () => {
      qc.setQueryData(queryKey, { draft: null, ai: null });
      void qc.invalidateQueries({ queryKey: draftAnswerKeys.waiting() });
    },
  });
  return { answer, remove };
}

/** The member's mail with a draft answer waiting, for Home. */
export function useWaitingDraftAnswers(enabled: boolean) {
  const { mailAi } = useAppApi();
  return useQuery({
    queryKey: draftAnswerKeys.waiting(),
    queryFn: async () => (await mailAi.draftAnswers()).data,
    enabled,
    retry: false,
    // Mail comes in while Home is not on screen.
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    meta: { persist: false },
  });
}
