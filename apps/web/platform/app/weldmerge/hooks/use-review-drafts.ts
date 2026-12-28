/**
 * The pending line comments of a pull request's review, kept until the review
 * is sent. They live outside the panel, so going to the next pull request,
 * closing the panel or opening another page doesn't lose them, and in the tab's
 * session storage, so a reload doesn't either. Kept per member and pull request.
 */

import { useCallback } from 'react';
import { useAtom } from 'jotai';
import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { useAuth } from '@/lib/auth';
import type { DraftComment } from '../components/diff/file-diff';

type DraftsByReview = Record<string, DraftComment[]>;

const NO_DRAFTS: DraftComment[] = [];

export const reviewDraftsAtom = atomWithStorage<DraftsByReview>(
  'weldmerge:review-drafts',
  {},
  createJSONStorage<DraftsByReview>(() => sessionStorage),
  { getOnInit: true },
);

let sequence = 0;
/** Unique across reloads too: drafts from before one are still in the list. */
const draftId = () => `draft_${Date.now().toString(36)}_${++sequence}`;

export function useReviewDrafts(pullRequestId: string) {
  const { userId } = useAuth();
  const [all, setAll] = useAtom(reviewDraftsAtom);
  const key = `${userId ?? ''}:${pullRequestId}`;

  const update = useCallback(
    (change: (current: DraftComment[]) => DraftComment[]) =>
      setAll((current) => {
        const { [key]: mine = NO_DRAFTS, ...rest } = current;
        const next = change(mine);
        return next.length > 0 ? { ...rest, [key]: next } : rest;
      }),
    [key, setAll],
  );

  return {
    drafts: all[key] ?? NO_DRAFTS,
    addDraft: useCallback(
      (draft: Omit<DraftComment, 'id'>) => update((current) => [...current, { ...draft, id: draftId() }]),
      [update],
    ),
    removeDrafts: useCallback(
      (ids: readonly string[]) => update((current) => current.filter((draft) => !ids.includes(draft.id))),
      [update],
    ),
  };
}
