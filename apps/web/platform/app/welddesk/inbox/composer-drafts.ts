/**
 * What an agent has written but not sent, per conversation. It outlives the
 * reply box: opening another ticket or closing the box keeps the text, and
 * whatever still arrives for a ticket (a saved reply, a translation, an
 * upload) lands in that ticket's draft, never in the one now on screen.
 *
 * A reply, a forward and an internal note each keep their own text, so a note
 * to the team never turns up in a box that writes to the customer.
 *
 * In memory only: customer text is not written to the browser's storage.
 */

import { useCallback } from 'react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import type { DeskMessageAttachment } from '@/hooks/queries/use-desk-queries';
import type { EmailRecipientsState } from './email-recipients';
import type { EmailComposeMode } from './email-thread';
import type { NoteMention } from './note-mentions';

export type ComposerTab = 'reply' | 'note';

export interface PendingFile {
  key: string;
  name: string;
  /** Set once it is uploaded. */
  attachment?: DeskMessageAttachment;
}

interface DraftText {
  body: string;
  files: PendingFile[];
}

type DraftKind = 'reply' | 'forward' | 'note';

/** The mode a reply box is in. */
export interface ComposerMode {
  tab: ComposerTab;
  mode: EmailComposeMode;
}

export interface ComposerDraft extends ComposerMode {
  texts: Partial<Record<DraftKind, DraftText>>;
  /** Email: the To and Cc as edited; without it the mode's own apply. */
  recipients?: EmailRecipientsState;
  /** The teammates picked with "@". */
  mentions: NoteMention[];
}

const EMPTY_TEXT: DraftText = { body: '', files: [] };

const draftsAtom = atom<Record<string, ComposerDraft | undefined>>({});
/** The email conversations whose reply box is open, and how it was opened. */
const openBoxesAtom = atom<Record<string, ComposerMode | undefined>>({});

function kindOf({ tab, mode }: ComposerMode): DraftKind {
  if (tab === 'note') return 'note';
  return mode === 'forward' ? 'forward' : 'reply';
}

/** The text of the mode the box is in. */
export function draftText(draft: ComposerDraft): DraftText {
  return draft.texts[kindOf(draft)] ?? EMPTY_TEXT;
}

export function withDraftText(draft: ComposerDraft, change: Partial<DraftText>): ComposerDraft {
  return { ...draft, texts: { ...draft.texts, [kindOf(draft)]: { ...draftText(draft), ...change } } };
}

/** Changes one file wherever it now is; `null` takes it out. */
export function withDraftFile(draft: ComposerDraft, key: string, attachment: DeskMessageAttachment | null): ComposerDraft {
  const update = (text: DraftText): DraftText => ({
    ...text,
    files: text.files.flatMap((file) => {
      if (file.key !== key) return [file];
      return attachment ? [{ ...file, attachment }] : [];
    }),
  });
  const texts = Object.fromEntries(Object.entries(draft.texts).map(([kind, text]) => [kind, update(text)]));
  return { ...draft, texts };
}

/**
 * Switches the open box to another mode. The agent sees the text and takes it
 * along, unless that mode already has a text of its own.
 */
export function withDraftMode(draft: ComposerDraft, next: Partial<ComposerMode>): ComposerDraft {
  const switched: ComposerDraft = { ...draft, ...next };
  const from = kindOf(draft);
  const to = kindOf(switched);
  const target = draftText(switched);
  if (from === to || target.body.trim() || target.files.length > 0) return switched;
  return { ...switched, texts: { ...draft.texts, [from]: undefined, [to]: draftText(draft) } };
}

/** A conversation's draft (`initial` until something is written) and how to change it, also after the box is gone. */
export function useComposerDraft(conversationId: string, initial: ComposerMode) {
  const drafts = useAtomValue(draftsAtom);
  const setDrafts = useSetAtom(draftsAtom);
  const { tab, mode } = initial;
  const update = useCallback(
    (change: (draft: ComposerDraft) => ComposerDraft) =>
      setDrafts((prev) => ({
        ...prev,
        [conversationId]: change(prev[conversationId] ?? { tab, mode, texts: {}, mentions: [] }),
      })),
    [conversationId, mode, setDrafts, tab],
  );
  const draft: ComposerDraft = drafts[conversationId] ?? { tab, mode, texts: {}, mentions: [] };
  return [draft, update] as const;
}

/** An email conversation's reply box: how it is open (null: the reply bar shows), and opening and closing it. */
export function useEmailComposerBox(conversationId: string) {
  const openBoxes = useAtomValue(openBoxesAtom);
  const setOpenBoxes = useSetAtom(openBoxesAtom);
  const setDrafts = useSetAtom(draftsAtom);
  const open = useCallback(
    (box: ComposerMode) => {
      // A kept draft opens in the mode that was asked for, with that mode's own text and recipients.
      setDrafts((prev) => {
        const draft = prev[conversationId];
        if (!draft) return prev;
        const recipients = draft.mode === box.mode ? draft.recipients : undefined;
        return { ...prev, [conversationId]: { ...draft, ...box, recipients } };
      });
      setOpenBoxes((prev) => ({ ...prev, [conversationId]: box }));
    },
    [conversationId, setDrafts, setOpenBoxes],
  );
  const close = useCallback(
    () => setOpenBoxes((prev) => ({ ...prev, [conversationId]: undefined })),
    [conversationId, setOpenBoxes],
  );
  return { box: openBoxes[conversationId] ?? null, open, close };
}
