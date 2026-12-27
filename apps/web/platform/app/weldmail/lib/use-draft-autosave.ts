import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppApi, useAppApiClient } from '@/lib/api/use-app-api';
import { mailKeys } from '@/hooks/queries/use-mail-queries';
import {
  DraftAutosaver,
  offerDraftHandoff,
  takeDraftHandoff,
  type DraftChange,
  type DraftDiscardResult,
  type DraftFields,
  type DraftPersistence,
} from './draft-autosave';
import { draftAttachmentId } from './compose-file';
import { withForwardChoices } from './forwarded-original';
import { uploadMailAttachments, type MailUploadClient } from './upload-attachments';

// Matches the `subject` limit on /api/mail-drafts.
const MAX_SUBJECT_LENGTH = 998;

interface UseDraftAutosaveOptions {
  accountId: string | undefined;
  /** An already-saved draft that this compose session continues. */
  initialDraftId?: string | null;
  /** False while the compose surface is closed (the floating panel stays mounted). */
  active?: boolean;
  /** False while the form is not yet the user's (e.g. an opened draft still loading). */
  enabled?: boolean;
  /** False where no other compose surface hands its draft over (the reply box). */
  takesHandoff?: boolean;
}

function toPayload(fields: DraftFields) {
  return {
    subject: fields.subject.slice(0, MAX_SUBJECT_LENGTH),
    to: fields.to,
    cc: fields.cc,
    bcc: fields.bcc,
    body: fields.body,
    htmlBody: withForwardChoices(fields.htmlBody, fields.forward),
    ...(fields.inReplyTo ? { inReplyTo: fields.inReplyTo } : {}),
    // Null clears a group the draft was sent as before.
    fromAddress: fields.fromAddress ?? null,
    isForward: Boolean(fields.forward),
    ...(fields.forward ? { originalMessageId: fields.forward.messageId } : {}),
  };
}

/**
 * Autosaves the compose form as a mail draft. Report every change through
 * `schedule`; the draft is created on the first real content and updated after
 * that. `saveNow` is the explicit save, `discard` removes the draft (after a send
 * or an explicit delete), and `handOff` passes the draft to the other compose
 * surface when the user minimizes or expands. `detach` gives the saver away
 * altogether, for a mail that is minimized next to others.
 */
export function useDraftAutosave({
  accountId,
  initialDraftId = null,
  active = true,
  enabled = true,
  takesHandoff = true,
}: UseDraftAutosaveOptions) {
  const { mailDrafts } = useAppApi();
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  // The saver outlives renders, so it reads the changing inputs through refs.
  const accountIdRef = useRef(accountId);
  const enabledRef = useRef(enabled);
  const apiRef = useRef(mailDrafts);
  const getClientRef = useRef(getClient);
  // Attachments of the opened draft that compose can't show; they stay on it.
  const otherAttachmentIdsRef = useRef<string[]>([]);
  const queryClientRef = useRef(queryClient);
  const saverRef = useRef<DraftAutosaver | null>(null);
  const activeRef = useRef(false);
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  useEffect(() => {
    accountIdRef.current = accountId;
    enabledRef.current = enabled;
    apiRef.current = mailDrafts;
    getClientRef.current = getClient;
    queryClientRef.current = queryClient;
  });

  const createSaver = useCallback((): DraftAutosaver => {
    // The saver can move to another compose surface, so it keeps its own list.
    const otherAttachmentIds = otherAttachmentIdsRef.current;
    let attachmentIds: string[] = [];
    const persistence: DraftPersistence = {
      storeFiles: async (fields) => {
        attachmentIds = [...otherAttachmentIds];
        const files = fields.attachments ?? [];
        if (files.length === 0) return true;
        // One by one, so a file that can't be stored doesn't take the others along.
        const results = await Promise.allSettled(
          files.map(async (file) => {
            const client: MailUploadClient = await getClientRef.current();
            return uploadMailAttachments(client, accountIdRef.current ?? '', [file]);
          }),
        );
        for (const result of results) {
          if (result.status === 'fulfilled') attachmentIds.push(...result.value.map(draftAttachmentId));
        }
        return results.every((result) => result.status === 'fulfilled');
      },
      create: async (targetAccountId, fields) => {
        const res = await apiRef.current.create({
          accountId: targetAccountId,
          ...toPayload(fields),
          attachmentIds,
        });
        return res.data.id;
      },
      update: async (draftId, fields) => {
        await apiRef.current.update(draftId, { ...toPayload(fields), attachmentIds });
      },
      remove: (draftId) => apiRef.current.delete(draftId),
    };
    const onChange = (change: DraftChange) => {
      if (saverRef.current === saver) setDraftId(saver.draftId);
      void queryClientRef.current.invalidateQueries({ queryKey: mailKeys.drafts() });
      // Drafts count in the sidebar.
      if (change !== 'updated' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('mail-messages-changed'));
      }
    };
    const saver = new DraftAutosaver({
      persistence,
      getAccountId: () => accountIdRef.current,
      draftId: initialDraftId,
      onChange,
    });
    return saver;
  }, [initialDraftId]);

  const getSaver = useCallback((): DraftAutosaver => {
    saverRef.current ??= createSaver();
    return saverRef.current;
  }, [createSaver]);

  // One saver per compose session. Cleanup is deferred a tick so a StrictMode
  // re-mount (cleanup immediately followed by setup) keeps the same saver.
  useEffect(() => {
    if (!active) return undefined;
    activeRef.current = true;
    if (!saverRef.current || saverRef.current.isClosed) {
      saverRef.current = (takesHandoff ? takeDraftHandoff(accountIdRef.current) : null) ?? createSaver();
    }
    return () => {
      activeRef.current = false;
      setTimeout(() => {
        if (activeRef.current) return;
        const saver = saverRef.current;
        saverRef.current = null;
        void saver?.finish();
      }, 0);
    };
  }, [active, createSaver, takesHandoff]);

  const schedule = useCallback(
    (fields: DraftFields) => {
      if (!enabledRef.current) return;
      getSaver().schedule(fields);
    },
    [getSaver],
  );

  const saveNow = useCallback((fields: DraftFields): Promise<boolean> => getSaver().save(fields), [getSaver]);

  const discard = useCallback((): Promise<DraftDiscardResult> => getSaver().discard(), [getSaver]);

  const handOff = useCallback(() => {
    offerDraftHandoff(getSaver(), accountIdRef.current);
    saverRef.current = null;
    setDraftId(null);
  }, [getSaver]);

  // The caller keeps the saver (and with it the draft); this session starts over.
  const detach = useCallback((): DraftAutosaver => {
    const saver = getSaver();
    saverRef.current = null;
    return saver;
  }, [getSaver]);

  // The sending account changed. A draft belongs to one account, so the one
  // already saved is removed and the next save creates it under the new account.
  const switchAccount = useCallback(
    (nextAccountId: string) => {
      accountIdRef.current = nextAccountId;
      const previous = saverRef.current;
      saverRef.current = createSaver();
      void previous?.discard();
    },
    [createSaver],
  );

  /** Attachments of the opened draft to leave on it, see `filesOfDraft`. Call before the first save. */
  const keepAttachmentIds = useCallback((ids: string[]) => {
    otherAttachmentIdsRef.current.push(...ids);
  }, []);

  /** Starts a new mail on the same surface; the draft of the last one is left as it is. */
  const restart = useCallback(() => {
    saverRef.current = null;
    setDraftId(null);
  }, []);

  /** Saves what is written as a draft and starts over; resolves to false, going on as before, when that failed. */
  const saveAndRestart = useCallback(
    async (fields: DraftFields): Promise<boolean> => {
      const saver = getSaver();
      if (!(await saver.save(fields))) return false;
      await saver.finish();
      if (saverRef.current === saver) restart();
      return true;
    },
    [getSaver, restart],
  );

  return {
    schedule,
    saveNow,
    discard,
    handOff,
    detach,
    switchAccount,
    keepAttachmentIds,
    saveAndRestart,
    restart,
    /** The draft being kept up to date, if there is one yet. */
    draftId,
  };
}
