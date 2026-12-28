/**
 * Keeps a chat message that could not be sent when its composer is no longer
 * open: it becomes the draft of the channel or thread it was written for, in
 * front of a draft that is there already.
 */

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useUpsertDraft, weldchatExtrasKeys } from '@/hooks/queries/use-weldchat-extras-queries';
import type { ChatAttachmentInput, DraftItem } from '@weldsuite/core-api-client/schemas/weldchat-drafts';

export interface FailedMessage {
  channelId: string;
  parentId: string | null;
  content: string;
  attachments: ChatAttachmentInput[];
}

export function useKeepFailedMessage() {
  const queryClient = useQueryClient();
  const { mutateAsync: upsertDraft } = useUpsertDraft();

  return useCallback(
    async ({ channelId, parentId, content, attachments }: FailedMessage) => {
      // The composer saved what was typed next as it closed: a save replaces the draft, so read it first.
      await queryClient.refetchQueries({ queryKey: weldchatExtrasKeys.draftsList() });
      const waiting = queryClient
        .getQueryData<{ data: DraftItem[] }>(weldchatExtrasKeys.draftsList())
        ?.data.find((d) => d.channelId === channelId && (d.threadParentMessageId ?? null) === parentId);
      const files = [...attachments, ...(waiting?.attachments ?? [])];
      await upsertDraft({
        channelId,
        threadParentMessageId: parentId ?? undefined,
        content: [content, waiting?.content ?? ''].filter((text) => text.trim()).join('\n'),
        attachments: files.length > 0 ? files : undefined,
      });
    },
    [queryClient, upsertDraft],
  );
}
